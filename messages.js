// Envoi de SMS en masse aux contacts (page Contacts). Les inscriptions du formulaire n'en font pas partie.
// SMS_MODE=simulation : tout le parcours fonctionne mais aucun SMS ne part.
// SMS_MODE=brevo (+ BREVO_API_KEY) : envoi réel via l'API Brevo.

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { STATUTS, listerContacts } from './contacts.js';
import { MAX_SMS, infosSms, normaliserTelephone } from './private/sms.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Erreur qui rend inutile la suite de la file (clé refusée, crédits épuisés…)
class ErreurBloquante extends Error {}

const FOURNISSEURS = {
  simulation: {
    nom: 'Simulation',
    async envoyer() {
      await sleep(40); // imite le temps de réponse d'un prestataire
      return { id: `sim-${randomUUID().slice(0, 8)}` };
    },
  },
  brevo: {
    nom: 'Brevo',
    async envoyer({ telephone, texte, expediteur }) {
      // SMS de type marketing : mention de désinscription obligatoire, Brevo remplace [STOP_CODE] par son numéro
      const content = `${texte}\nSTOP au [STOP_CODE]`;
      let res;
      try {
        res = await fetch('https://api.brevo.com/v3/transactionalSMS/send', {
          method: 'POST',
          headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({
            sender: expediteur,
            recipient: telephone.replace(/^\+/, ''),
            content,
            type: 'marketing',
            tag: 'cenacle',
            unicodeEnabled: infosSms(texte).unicode,
          }),
          signal: AbortSignal.timeout(15000),
        });
      } catch (err) {
        throw new Error(`Brevo injoignable : ${err?.message ?? err}`);
      }
      const corps = await res.json().catch(() => ({}));
      if (res.ok) return { id: corps.messageId };
      const message = `Brevo ${res.status} : ${corps.message || corps.code || 'erreur inconnue'}`;
      const code = String(corps.code ?? '') + ' ' + String(corps.message ?? '');
      if (res.status === 401 || res.status === 403 || /credit|unauthori|authentication|not_enough/i.test(code)) {
        throw new ErreurBloquante(message);
      }
      throw new Error(message);
    },
  },
};

let MODE = Object.hasOwn(FOURNISSEURS, process.env.SMS_MODE) ? process.env.SMS_MODE : 'simulation';
if (MODE === 'brevo' && !process.env.BREVO_API_KEY) {
  console.warn('SMS_MODE=brevo mais BREVO_API_KEY est vide : retour au mode simulation.');
  MODE = 'simulation';
}
const fournisseur = FOURNISSEURS[MODE];
const EXPEDITEUR = (process.env.SMS_EXPEDITEUR || 'CENACLE').slice(0, 11);
const PRIX_FRANCE = Number(process.env.SMS_PRIX_FRANCE) || 0.05;
const PRIX_ETRANGER = Number(process.env.SMS_PRIX_ETRANGER) || 0.1;
const SMS_PAR_SECONDE = Number(process.env.SMS_PAR_SECONDE) || 10;
const MAX_TEXTE = 1000;

// Mot de passe d'envoi : distinct de celui de l'admin, demandé avant chaque envoi groupé.
// Obligatoire en mode réel ; en simulation, demandé seulement s'il est défini.
const sha256 = (v) => createHash('sha256').update(String(v)).digest();
let MDP_ENVOI = process.env.SMS_MOT_DE_PASSE || '';
if (MDP_ENVOI && (MDP_ENVOI.length < 8 || MDP_ENVOI === process.env.ADMIN_PASSWORD)) {
  console.warn("SMS_MOT_DE_PASSE refusé : 8 caractères minimum et différent d'ADMIN_PASSWORD. Envois groupés bloqués.");
  MDP_ENVOI = null; // null = configuré mais invalide : on bloque
}
const MDP_REQUIS = MDP_ENVOI !== '' || MODE !== 'simulation';
const echecsMdp = new Map(); // ip -> { n, jusqua }
const MAX_ECHECS = 5;
const BLOCAGE_MS = 15 * 60 * 1000;

// Renvoie null si l'envoi est autorisé, sinon [statut HTTP, message]
function verifierMdpEnvoi(ip, saisi) {
  if (!MDP_REQUIS) return null;
  if (!MDP_ENVOI) return [503, "Envoi groupé bloqué : le mot de passe d'envoi (SMS_MOT_DE_PASSE) est absent ou invalide sur le serveur (voir .env)."];
  const e = echecsMdp.get(ip);
  if (e && e.n >= MAX_ECHECS && e.jusqua > Date.now()) return [429, 'Trop d’essais. Réessayez dans 15 minutes.'];
  if (timingSafeEqual(sha256(saisi ?? ''), sha256(MDP_ENVOI))) {
    echecsMdp.delete(ip);
    return null;
  }
  const n = (e && e.jusqua > Date.now() ? e.n : 0) + 1;
  echecsMdp.set(ip, { n, jusqua: Date.now() + BLOCAGE_MS });
  return [403, n >= MAX_ECHECS ? 'Mot de passe d’envoi incorrect. Trop d’essais : réessayez dans 15 minutes.' : `Mot de passe d’envoi incorrect (${MAX_ECHECS - n} essai${MAX_ECHECS - n > 1 ? 's' : ''} restant${MAX_ECHECS - n > 1 ? 's' : ''}).`];
}

function nettoyerFiltres(brut) {
  const liste = (v) => (Array.isArray(v) ? v.map(String).slice(0, 100) : []);
  // Aucun statut coché = personne ; statut non précisé = les contacts « à contacter »
  const statuts = Array.isArray(brut?.statuts) ? liste(brut.statuts).filter((s) => STATUTS.includes(s)) : ['contact'];
  return {
    statuts,
    franceSeulement: brut?.franceSeulement !== false,
  };
}

function verifierTexte(brut) {
  const texte = String(brut ?? '').trim();
  if (!texte) return { error: 'Le message est vide.' };
  if (texte.length > MAX_TEXTE) return { error: 'Le message est trop long.' };
  const sms = infosSms(texte);
  if (sms.sms > MAX_SMS) return { error: `Le message dépasse ${MAX_SMS} SMS : raccourcissez-le.` };
  return { texte, sms };
}

export function setupMessages(app, db, requireApi) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS campagnes (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      cle          TEXT UNIQUE,
      texte        TEXT NOT NULL,
      filtres      TEXT NOT NULL,
      sms_par_dest INTEGER NOT NULL,
      cout_estime  REAL NOT NULL DEFAULT 0,
      mode         TEXT NOT NULL,
      test         INTEGER NOT NULL DEFAULT 0,
      statut       TEXT NOT NULL DEFAULT 'en_cours',
      created_at   TEXT NOT NULL DEFAULT (datetime('now')),
      terminee_at  TEXT
    );
    CREATE TABLE IF NOT EXISTS envois (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      campagne_id    INTEGER NOT NULL REFERENCES campagnes(id),
      inscription_id INTEGER,
      nom            TEXT NOT NULL DEFAULT '',
      telephone      TEXT NOT NULL,
      statut         TEXT NOT NULL DEFAULT 'en_attente',
      fournisseur_id TEXT,
      erreur         TEXT,
      envoye_at      TEXT
    );
    CREATE INDEX IF NOT EXISTS envois_attente ON envois (statut, id);
    CREATE TABLE IF NOT EXISTS desinscriptions (
      telephone  TEXT PRIMARY KEY,
      source     TEXT NOT NULL DEFAULT 'manuel',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  function audience(filtres) {
    const liste = [];
    let desinscrits = 0;
    for (const c of listerContacts(db)) {
      if (!filtres.statuts.includes(c.statut)) continue;
      if (filtres.franceSeulement && !c.telephone.startsWith('+33')) continue;
      if (c.stop) { desinscrits += 1; continue; }
      liste.push({ id: null, nom: c.nom, tel: c.telephone, france: c.telephone.startsWith('+33') });
    }
    return { liste, desinscrits };
  }

  function estimer(liste, smsParDest) {
    const france = liste.filter((d) => d.france).length;
    const etranger = liste.length - france;
    const cout = smsParDest * (france * PRIX_FRANCE + etranger * PRIX_ETRANGER);
    return { france, etranger, cout: Math.round(cout * 100) / 100 };
  }

  // --- File d'envoi : traite les SMS en attente un par un, au débit autorisé ---
  let enCours = false;
  const prochain = db.prepare(`
    SELECT e.id, e.campagne_id, e.telephone, c.texte FROM envois e
    JOIN campagnes c ON c.id = e.campagne_id
    WHERE e.statut = 'en_attente' ORDER BY e.id LIMIT 1`);
  const marquerEnvoye = db.prepare("UPDATE envois SET statut = 'envoye', fournisseur_id = ?, envoye_at = datetime('now') WHERE id = ?");
  const marquerEchec = db.prepare("UPDATE envois SET statut = 'echec', erreur = ? WHERE id = ?");
  const echouerReste = db.prepare("UPDATE envois SET statut = 'echec', erreur = ? WHERE campagne_id = ? AND statut = 'en_attente'");
  const terminer = db.prepare(`
    UPDATE campagnes SET statut = 'terminee', terminee_at = datetime('now')
    WHERE id = ? AND NOT EXISTS (SELECT 1 FROM envois WHERE campagne_id = ? AND statut = 'en_attente')`);

  async function traiterFile() {
    if (enCours) return;
    enCours = true;
    try {
      for (let e = prochain.get(); e; e = prochain.get()) {
        try {
          const r = await fournisseur.envoyer({ telephone: e.telephone, texte: e.texte, expediteur: EXPEDITEUR });
          marquerEnvoye.run(String(r.id ?? ''), e.id);
        } catch (err) {
          const message = String(err?.message ?? err).slice(0, 300);
          marquerEchec.run(message, e.id);
          // Clé refusée ou crédits épuisés : inutile d'insister sur le reste de la campagne
          if (err instanceof ErreurBloquante) echouerReste.run(message, e.campagne_id);
        }
        terminer.run(e.campagne_id, e.campagne_id);
        await sleep(1000 / SMS_PAR_SECONDE);
      }
    } finally {
      enCours = false;
    }
  }

  function creerCampagne({ cle, texte, filtres, smsParDest, cout, test, destinataires }) {
    db.exec('BEGIN');
    try {
      const { lastInsertRowid: id } = db
        .prepare(
          `INSERT INTO campagnes (cle, texte, filtres, sms_par_dest, cout_estime, mode, test)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(cle, texte, JSON.stringify(filtres), smsParDest, cout, MODE, test ? 1 : 0);
      const ajouter = db.prepare('INSERT INTO envois (campagne_id, inscription_id, nom, telephone) VALUES (?, ?, ?, ?)');
      for (const d of destinataires) ajouter.run(id, d.id ?? null, d.nom ?? '', d.tel);
      db.exec('COMMIT');
      return Number(id);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  app.use('/api/messages', requireApi);

  app.get('/api/messages/infos', (req, res) => {
    const contacts = listerContacts(db);
    const compter = (valeurs) => {
      const m = new Map();
      for (const v of valeurs) m.set(v, (m.get(v) ?? 0) + 1);
      return [...m].map(([valeur, nombre]) => ({ valeur, nombre })).sort((a, b) => b.nombre - a.nombre);
    };
    res.json({
      mode: MODE,
      fournisseur: fournisseur.nom,
      expediteur: EXPEDITEUR,
      motDePasseRequis: MDP_REQUIS,
      prix: { france: PRIX_FRANCE, etranger: PRIX_ETRANGER },
      total: contacts.length,
      statuts: compter(contacts.map((c) => c.statut)).map((s) => ({
        ...s,
        france: contacts.filter((c) => c.statut === s.valeur && c.telephone.startsWith('+33')).length,
      })),
    });
  });

  app.post('/api/messages/apercu', (req, res) => {
    const filtres = nettoyerFiltres(req.body?.filtres);
    const { liste, ...exclus } = audience(filtres);
    const sms = infosSms(String(req.body?.texte ?? '').trim());
    res.json({ destinataires: liste.length, ...exclus, sms, ...estimer(liste, sms.sms) });
  });

  app.post('/api/messages/test', (req, res) => {
    const { texte, sms, error } = verifierTexte(req.body?.texte);
    if (error) return res.status(400).json({ error });
    const tel = normaliserTelephone(req.body?.telephone);
    if (!tel) return res.status(400).json({ error: 'Numéro de test invalide. Exemple : 06 12 34 56 78 ou +225 07 12 34 56 78.' });
    const france = tel.startsWith('+33');
    const id = creerCampagne({
      cle: null, texte, filtres: {}, smsParDest: sms.sms, test: true,
      cout: Math.round(sms.sms * (france ? PRIX_FRANCE : PRIX_ETRANGER) * 100) / 100,
      destinataires: [{ nom: 'Test', tel }],
    });
    traiterFile();
    res.status(201).json({ id });
  });

  app.post('/api/messages/campagnes', (req, res) => {
    const { texte, sms, error } = verifierTexte(req.body?.texte);
    if (error) return res.status(400).json({ error });
    const cle = String(req.body?.cle ?? '');
    if (!/^[\w-]{8,64}$/.test(cle)) return res.status(400).json({ error: 'Requête invalide' });
    const refus = verifierMdpEnvoi(req.ip, req.body?.motDePasse);
    if (refus) return res.status(refus[0]).json({ error: refus[1] });
    // Double clic ou renvoi du formulaire : on ne crée pas une deuxième campagne
    const existante = db.prepare('SELECT id FROM campagnes WHERE cle = ?').get(cle);
    if (existante) return res.json({ id: existante.id });

    const filtres = nettoyerFiltres(req.body?.filtres);
    const { liste } = audience(filtres);
    if (liste.length === 0) return res.status(400).json({ error: 'Aucun destinataire ne correspond à ces critères.' });
    if (Number(req.body?.attendus) !== liste.length) {
      return res.status(409).json({ error: 'Le nombre de destinataires a changé entre-temps. Vérifiez puis confirmez à nouveau.' });
    }
    const { cout } = estimer(liste, sms.sms);
    const id = creerCampagne({ cle, texte, filtres, smsParDest: sms.sms, cout, test: false, destinataires: liste });
    traiterFile();
    res.status(201).json({ id });
  });

  app.get('/api/messages/campagnes', (req, res) => {
    res.json(
      db
        .prepare(
          `SELECT c.id, c.texte, c.sms_par_dest, c.cout_estime, c.mode, c.test, c.statut, c.created_at, c.terminee_at,
                  COUNT(e.id) AS destinataires,
                  SUM(e.statut = 'envoye') AS envoyes,
                  SUM(e.statut = 'echec') AS echecs,
                  SUM(e.statut = 'en_attente') AS en_attente
           FROM campagnes c LEFT JOIN envois e ON e.campagne_id = c.id
           GROUP BY c.id ORDER BY c.id DESC LIMIT 200`
        )
        .all()
    );
  });

  app.get('/api/messages/campagnes/:id', (req, res) => {
    const campagne = db.prepare('SELECT * FROM campagnes WHERE id = ?').get(req.params.id);
    if (!campagne) return res.status(404).json({ error: 'Introuvable' });
    const envois = db
      .prepare('SELECT nom, telephone, statut, erreur, envoye_at FROM envois WHERE campagne_id = ? ORDER BY id')
      .all(req.params.id);
    res.json({ ...campagne, filtres: JSON.parse(campagne.filtres), envois });
  });

  app.get('/api/messages/desinscriptions', (req, res) => {
    res.json(db.prepare('SELECT telephone, source, created_at FROM desinscriptions ORDER BY created_at DESC').all());
  });

  app.post('/api/messages/desinscriptions', (req, res) => {
    const tel = normaliserTelephone(req.body?.telephone);
    if (!tel) return res.status(400).json({ error: 'Numéro invalide.' });
    db.prepare("INSERT OR IGNORE INTO desinscriptions (telephone, source) VALUES (?, 'manuel')").run(tel);
    res.status(201).json({ telephone: tel });
  });

  app.delete('/api/messages/desinscriptions/:telephone', (req, res) => {
    const r = db.prepare('DELETE FROM desinscriptions WHERE telephone = ?').run(req.params.telephone);
    if (r.changes === 0) return res.status(404).json({ error: 'Introuvable' });
    res.status(204).end();
  });

  // Reprend les envois interrompus par un redémarrage du serveur
  traiterFile();
}
