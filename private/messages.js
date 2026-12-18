import { infosSms, versGsm } from '/admin/sms.js';

const $ = (s) => document.querySelector(s);
const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const fmtDateTime = (d) =>
  d ? new Date(`${d.replace(' ', 'T')}Z`).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '';
const STATUTS = { envoye: 'Envoyé', echec: 'Échec', en_attente: 'En attente' };

let infos = null;
let apercu = null;
let cleEnvoi = null;
let timerApercu = null;
let timerHistorique = null;

async function api(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : {},
  });
  if (res.status === 401) {
    location.assign('/login');
    throw new Error('Connexion requise');
  }
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw Object.assign(new Error(data?.error || 'Erreur serveur'), { statut: res.status });
  return data;
}

const STATUTS_CONTACT = { contact: 'À contacter', membre: 'Membres AMCP' };

function filtres() {
  const coches = (sel) => [...document.querySelectorAll(`${sel} input:checked`)].map((i) => i.value);
  return {
    statuts: coches('#f-statuts'),
    franceSeulement: $('#f-france').checked,
  };
}

// Nombre de numéros français parmi les statuts cochés
function majNombreFrance() {
  const coches = filtres().statuts;
  const n = (infos?.statuts ?? []).filter((s) => coches.includes(s.valeur)).reduce((t, s) => t + (s.france ?? 0), 0);
  $('#nb-france').textContent = `(${n})`;
}

function cases(container, items, libelle, cochees = []) {
  container.replaceChildren();
  if (!items.length) {
    container.textContent = 'Aucun contact pour le moment.';
    return;
  }
  for (const item of items) {
    const label = document.createElement('label');
    label.className = 'check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = item.valeur;
    input.checked = cochees.includes(item.valeur);
    const span = document.createElement('span');
    span.textContent = `${libelle(item.valeur)} (${item.nombre})`;
    label.append(input, span);
    container.append(label);
  }
}

// Avertit hors des horaires respectueux (heure de Paris) : dimanche, avant 8 h, après 20 h
function avertissementHoraire() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', hour: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  const heure = Number(parts.hour);
  if (parts.weekday === 'dimanche') return 'Nous sommes dimanche : il est d’usage de ne pas envoyer de SMS ce jour-là.';
  if (heure < 8 || heure >= 20) return `Il est ${heure} h à Paris : il est d’usage d’envoyer entre 8 h et 20 h.`;
  return '';
}

function majCompteur() {
  const texte = $('#texte').value.trim();
  const sms = infosSms(texte);
  $('#counter').textContent = texte
    ? `${sms.caracteres} caractères · ${sms.sms} SMS par personne · encore ${sms.restants} caractères avant le SMS suivant`
    : 'Le message est vide.';
  $('#counter').classList.toggle('counter-warn', sms.sms > 1);
  $('#bubble').textContent = texte || 'Votre message apparaîtra ici.';
  $('#bubble').classList.toggle('bubble-empty', !texte);

  const warn = $('#unicode-warning');
  warn.hidden = !sms.unicode;
  if (sms.unicode) {
    const liste = sms.horsGsm.map((c) => (c.trim() ? `« ${c} »` : 'espace spéciale')).join(' ');
    $('#unicode-text').textContent =
      `Ces caractères réduisent un SMS de 160 à 70 caractères, ce qui multiplie le coût : ${liste}.`;
  }
}

function majResume() {
  const texte = $('#texte').value.trim();
  const btn = $('#send');
  if (!apercu) return;
  const n = apercu.destinataires;
  const exclus = [];
  if (apercu.desinscrits) exclus.push(`${apercu.desinscrits} désinscrit(s)`);
  $('#audience').textContent =
    `${n} personne${n > 1 ? 's' : ''} recevr${n > 1 ? 'ont' : 'a'} le message` +
    (apercu.etranger ? ` (dont ${apercu.etranger} à l’étranger)` : '') +
    (exclus.length ? ` · exclus : ${exclus.join(', ')}` : '') + '.';

  const total = n * apercu.sms.sms;
  $('#summary').textContent = texte
    ? `${n} destinataire${n > 1 ? 's' : ''} × ${apercu.sms.sms} SMS = ${total} SMS · coût estimé ${euros.format(apercu.cout)}`
    : 'Rédigez le message pour voir le coût estimé.';
  btn.disabled = !texte || n === 0 || apercu.sms.sms > 6;
  btn.textContent = n ? `Envoyer à ${n} personne${n > 1 ? 's' : ''}…` : 'Envoyer…';
}

async function rafraichirApercu() {
  try {
    apercu = await api('/api/messages/apercu', {
      method: 'POST',
      body: JSON.stringify({ filtres: filtres(), texte: $('#texte').value }),
    });
    majResume();
  } catch (err) {
    $('#audience').textContent = err.message;
  }
}

function planifierApercu() {
  clearTimeout(timerApercu);
  timerApercu = setTimeout(rafraichirApercu, 250);
}

function cellule(texte, className) {
  const td = document.createElement('td');
  td.textContent = texte;
  if (className) td.className = className;
  return td;
}

async function chargerHistorique() {
  const campagnes = await api('/api/messages/campagnes');
  const tbody = $('#history');
  tbody.replaceChildren();
  $('#history-empty').hidden = campagnes.length > 0;
  for (const c of campagnes) {
    const tr = document.createElement('tr');
    const extrait = c.texte.length > 60 ? `${c.texte.slice(0, 60)}…` : c.texte;
    const statut =
      c.statut === 'en_cours' ? `En cours (${c.envoyes + c.echecs}/${c.destinataires})` : 'Terminé';
    const badges = document.createElement('td');
    const st = document.createElement('span');
    st.className = `pill ${c.statut === 'en_cours' ? 'pill-run' : 'pill-ok'}`;
    st.textContent = statut;
    badges.append(st);
    if (c.test) {
      const t = document.createElement('span');
      t.className = 'pill pill-test';
      t.textContent = 'Test';
      badges.append(' ', t);
    }
    if (c.mode === 'simulation') {
      const s = document.createElement('span');
      s.className = 'pill pill-sim';
      s.textContent = 'Simulé';
      badges.append(' ', s);
    }
    const action = document.createElement('td');
    action.className = 'right';
    const btn = document.createElement('button');
    btn.className = 'btn btn-sm';
    btn.textContent = 'Détail';
    btn.addEventListener('click', () => ouvrirDetail(c.id));
    action.append(btn);
    tr.append(
      cellule(fmtDateTime(c.created_at)),
      cellule(extrait, 'msg-extract'),
      cellule(c.destinataires),
      cellule(c.envoyes ?? 0),
      cellule(c.echecs ?? 0),
      cellule(euros.format(c.cout_estime)),
      badges,
      action
    );
    tbody.append(tr);
  }
  clearTimeout(timerHistorique);
  if (campagnes.some((c) => c.statut === 'en_cours')) timerHistorique = setTimeout(chargerHistorique, 1500);
}

async function ouvrirDetail(id) {
  const c = await api(`/api/messages/campagnes/${id}`);
  $('#details-title').textContent = `${c.test ? 'Test' : 'Envoi'} du ${fmtDateTime(c.created_at)}`;
  $('#details-text').textContent = c.texte;
  const tbody = $('#details-rows');
  tbody.replaceChildren();
  for (const e of c.envois) {
    const tr = document.createElement('tr');
    tr.append(
      cellule(e.nom),
      cellule(e.telephone),
      cellule(STATUTS[e.statut] + (e.erreur ? ` : ${e.erreur}` : ''), `st-${e.statut}`)
    );
    tbody.append(tr);
  }
  $('#details').showModal();
}

async function chargerDesinscriptions() {
  const liste = await api('/api/messages/desinscriptions');
  const ul = $('#stop-list');
  ul.replaceChildren();
  if (!liste.length) {
    const li = document.createElement('li');
    li.className = 'hint';
    li.textContent = 'Aucun numéro désinscrit.';
    ul.append(li);
  }
  for (const d of liste) {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = `${d.telephone} — depuis le ${fmtDateTime(d.created_at)}`;
    const btn = document.createElement('button');
    btn.className = 'btn btn-sm';
    btn.textContent = 'Réinscrire';
    btn.addEventListener('click', async () => {
      await api(`/api/messages/desinscriptions/${encodeURIComponent(d.telephone)}`, { method: 'DELETE' });
      chargerDesinscriptions();
      rafraichirApercu();
    });
    li.append(span, btn);
    ul.append(li);
  }
}

function statut(texte, erreur = false) {
  $('#status').textContent = texte;
  $('#status').classList.toggle('status-error', erreur);
}

$('#texte').addEventListener('input', () => {
  majCompteur();
  cleEnvoi = null; // nouveau texte = nouvelle campagne
  planifierApercu();
});

$('#to-gsm').addEventListener('click', () => {
  $('#texte').value = versGsm($('#texte').value);
  $('#texte').dispatchEvent(new Event('input'));
});

for (const sel of ['#f-statuts', '#f-france']) {
  $(sel).addEventListener('input', () => {
    cleEnvoi = null;
    majNombreFrance();
    planifierApercu();
  });
}

$('#send-test').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await api('/api/messages/test', {
      method: 'POST',
      body: JSON.stringify({ texte: $('#texte').value, telephone: $('#test-tel').value }),
    });
    statut(infos.mode === 'simulation' ? 'Test simulé enregistré dans l’historique (aucun SMS envoyé).' : 'Test envoyé.');
    chargerHistorique();
  } catch (err) {
    statut(err.message, true);
  }
  btn.disabled = false;
});

$('#send').addEventListener('click', async () => {
  await rafraichirApercu();
  if ($('#send').disabled) return;
  const n = apercu.destinataires;
  $('#confirm-recap').textContent =
    `Vous allez envoyer ${n * apercu.sms.sms} SMS à ${n} personne${n > 1 ? 's' : ''}` +
    ` (coût estimé ${euros.format(apercu.cout)})` +
    (infos.mode === 'simulation' ? ' — en mode simulation, rien ne partira réellement.' : '. Cette action est définitive.');
  $('#confirm-text').textContent = $('#texte').value.trim();
  const horaire = avertissementHoraire();
  $('#confirm-time').hidden = !horaire;
  $('#confirm-time').textContent = horaire;
  $('#confirm-go').textContent = `Envoyer à ${n} personne${n > 1 ? 's' : ''}`;
  $('#confirm-mdp-label').hidden = !infos.motDePasseRequis;
  $('#confirm-mdp').value = '';
  $('#confirm-error').hidden = true;
  $('#confirm-send').showModal();
  if (infos.motDePasseRequis) $('#confirm-mdp').focus();
});

$('#confirm-cancel').addEventListener('click', () => $('#confirm-send').close());
// Le mot de passe ne reste jamais dans la page après fermeture
$('#confirm-send').addEventListener('close', () => { $('#confirm-mdp').value = ''; });
$('#confirm-mdp').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); $('#confirm-go').click(); }
});
$('#details-close').addEventListener('click', () => $('#details').close());

$('#confirm-go').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (infos.motDePasseRequis && !$('#confirm-mdp').value) {
    $('#confirm-error').textContent = 'Saisissez le mot de passe d’envoi.';
    $('#confirm-error').hidden = false;
    return;
  }
  btn.disabled = true;
  $('#confirm-error').hidden = true;
  cleEnvoi ??= crypto.randomUUID();
  try {
    await api('/api/messages/campagnes', {
      method: 'POST',
      body: JSON.stringify({
        texte: $('#texte').value,
        filtres: filtres(),
        attendus: apercu.destinataires,
        cle: cleEnvoi,
        motDePasse: $('#confirm-mdp').value,
      }),
    });
    $('#confirm-send').close();
    statut(infos.mode === 'simulation' ? 'Envoi simulé lancé : suivez-le dans l’historique.' : 'Envoi lancé : suivez-le dans l’historique.');
    $('#texte').value = '';
    $('#texte').dispatchEvent(new Event('input'));
    chargerHistorique();
  } catch (err) {
    if (err.statut === 403 || err.statut === 429 || err.statut === 503) {
      // Mot de passe refusé : on reste dans la fenêtre pour réessayer
      $('#confirm-error').textContent = err.message;
      $('#confirm-error').hidden = false;
      $('#confirm-mdp').value = '';
      $('#confirm-mdp').focus();
    } else {
      $('#confirm-send').close();
      statut(err.message, true);
      rafraichirApercu();
    }
  }
  btn.disabled = false;
});

$('#stop-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#stop-error').hidden = true;
  try {
    await api('/api/messages/desinscriptions', {
      method: 'POST',
      body: JSON.stringify({ telephone: $('#stop-tel').value }),
    });
    $('#stop-tel').value = '';
    chargerDesinscriptions();
    rafraichirApercu();
  } catch (err) {
    $('#stop-error').textContent = err.message;
    $('#stop-error').hidden = false;
  }
});

async function init() {
  infos = await api('/api/messages/infos');
  $('#sim-banner').hidden = infos.mode !== 'simulation';
  $('#sender').textContent = infos.expediteur;
  // Lien depuis la page Contacts : reprend la sélection (statut, France)
  const params = new URLSearchParams(location.search);
  const statuts = params.getAll('statut');
  cases($('#f-statuts'), infos.statuts, (v) => STATUTS_CONTACT[v] ?? v, statuts.length ? statuts : ['contact']);
  if (params.get('france') === '0') $('#f-france').checked = false;
  majNombreFrance();
  const horaire = avertissementHoraire();
  $('#time-warning').hidden = !horaire;
  $('#time-warning').textContent = horaire;
  majCompteur();
  await Promise.all([rafraichirApercu(), chargerHistorique(), chargerDesinscriptions()]);
}

init();
