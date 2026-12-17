// Carnet de contacts (à contacter, membres AMCP), une fiche par numéro de téléphone.
// Il est volontairement séparé des inscriptions du formulaire : le rapprochement viendra plus tard.

import { DIAL_CODES } from './public/pays.js';
import { normaliserTelephone } from './private/sms.js';

export const STATUTS = ['contact', 'membre'];
const MAX_NOM = 100;
const MAX_LIGNES = 5000;

// Indicatif → pays. Quand plusieurs pays partagent un indicatif, on garde le plus courant.
const PREFERES = { 1: 'US', 7: 'RU', 39: 'IT', 44: 'GB', 262: 'RE' };
const PAR_INDICATIF = new Map();
for (const [iso, code] of Object.entries(DIAL_CODES)) if (!PAR_INDICATIF.has(code)) PAR_INDICATIF.set(code, iso);
for (const [code, iso] of Object.entries(PREFERES)) PAR_INDICATIF.set(code, iso);

// Pays déduit de l'indicatif du numéro (+33… → FR). Les indicatifs font 1 à 4 chiffres.
export function paysDuTelephone(tel) {
  for (let n = 4; n >= 1; n--) {
    const iso = PAR_INDICATIF.get(tel.slice(1, 1 + n));
    if (iso) return iso;
  }
  return '';
}

const texte = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function creerTableContacts(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS contacts (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      telephone  TEXT NOT NULL UNIQUE,
      nom        TEXT NOT NULL DEFAULT '',
      statut     TEXT NOT NULL DEFAULT 'contact' CHECK (statut IN ('contact', 'membre')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS desinscriptions (
      telephone  TEXT PRIMARY KEY,
      source     TEXT NOT NULL DEFAULT 'manuel',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  // Les groupes d'origine ont été abandonnés
  const cols = db.prepare('PRAGMA table_info(contacts)').all().map((c) => c.name);
  if (cols.includes('sources')) db.exec('ALTER TABLE contacts DROP COLUMN sources');
}

export function listerContacts(db) {
  const stop = new Set(db.prepare('SELECT telephone FROM desinscriptions').all().map((r) => r.telephone));
  return db.prepare('SELECT telephone, nom, statut FROM contacts ORDER BY id').all().map((c) => ({
    telephone: c.telephone,
    nom: c.nom,
    statut: c.statut,
    pays: paysDuTelephone(c.telephone),
    stop: stop.has(c.telephone),
  }));
}

export function setupContacts(app, db, requireApi) {
  creerTableContacts(db);

  const trouver = db.prepare('SELECT * FROM contacts WHERE telephone = ?');
  const ajouter = db.prepare('INSERT INTO contacts (telephone, nom, statut) VALUES (?, ?, ?)');
  const modifier = db.prepare(
    "UPDATE contacts SET nom = ?, statut = ?, updated_at = datetime('now') WHERE telephone = ?"
  );

  app.use('/api/contacts', requireApi);

  app.get('/api/contacts', (req, res) => {
    res.json(listerContacts(db));
  });

  app.patch('/api/contacts/:telephone', (req, res) => {
    const tel = normaliserTelephone(req.params.telephone);
    const existant = tel && trouver.get(tel);
    if (!existant) return res.status(404).json({ error: 'Introuvable' });
    const nom = req.body?.nom === undefined ? existant.nom : texte(req.body.nom, MAX_NOM);
    const statut = req.body?.statut === undefined ? existant.statut : req.body.statut;
    if (!STATUTS.includes(statut)) return res.status(400).json({ error: 'Statut invalide.' });
    modifier.run(nom, statut, tel);
    res.json({ telephone: tel, nom, statut });
  });

  app.delete('/api/contacts/:telephone', (req, res) => {
    const tel = normaliserTelephone(req.params.telephone);
    const r = tel ? db.prepare('DELETE FROM contacts WHERE telephone = ?').run(tel) : { changes: 0 };
    if (r.changes === 0) return res.status(404).json({ error: 'Introuvable' });
    res.status(204).end();
  });

  // Import d'une liste : fusionne par numéro, garde un nom déjà saisi, ne rétrograde jamais un membre.
  app.post('/api/contacts/import', (req, res) => {
    const lignes = req.body?.lignes;
    if (!Array.isArray(lignes) || lignes.length === 0) return res.status(400).json({ error: 'Aucune ligne à importer.' });
    if (lignes.length > MAX_LIGNES) return res.status(400).json({ error: `${MAX_LIGNES} lignes maximum par import.` });
    const statutImport = req.body?.statut ?? 'contact';
    if (!STATUTS.includes(statutImport)) return res.status(400).json({ error: 'Statut invalide.' });

    const bilan = { ajoutes: 0, misAJour: 0, identiques: 0, invalides: 0 };
    db.exec('BEGIN');
    try {
      for (const l of lignes) {
        const tel = normaliserTelephone(l?.telephone);
        if (!tel) {
          bilan.invalides += 1;
          continue;
        }
        const nom = texte(l?.nom, MAX_NOM);
        const existant = trouver.get(tel);
        if (!existant) {
          ajouter.run(tel, nom, statutImport);
          bilan.ajoutes += 1;
          continue;
        }
        const statut = existant.statut === 'membre' || statutImport === 'membre' ? 'membre' : 'contact';
        const nouveauNom = existant.nom || nom;
        if (statut === existant.statut && nouveauNom === existant.nom) {
          bilan.identiques += 1;
        } else {
          modifier.run(nouveauNom, statut, tel);
          bilan.misAJour += 1;
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    res.json(bilan);
  });
}
