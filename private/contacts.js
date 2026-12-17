const $ = (s) => document.querySelector(s);
const countryNames = new Intl.DisplayNames(['fr'], { type: 'region' });
const STATUTS = { contact: 'À contacter', membre: 'Membre AMCP' };
const FILTRES = ['#f-q', '#f-statut', '#f-pays', '#f-stop'];

let contacts = [];
let selection = [];
const pager = creerPagination($('#pager'), () => afficher());
let enEdition = null;
let lignesImport = [];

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
  if (!res.ok) throw new Error(data?.error || 'Erreur serveur');
  return data;
}

const nomPays = (iso) => (iso === 'US' ? 'États-Unis / Canada' : iso ? countryNames.of(iso) : 'Inconnu');
const nomAffiche = (c) => c.nom || '';
// « +33612345678 » → « +33 6 12 34 56 78 » ; les autres pays restent groupés par 2 après l'indicatif
function telLisible(tel) {
  if (tel.startsWith('+33') && tel.length === 12) return `+33 ${tel[3]} ${tel.slice(4).match(/../g).join(' ')}`;
  return tel;
}
const normaliser = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function remplirSelect(select, valeurs, libelle) {
  const courant = select.value;
  const premier = select.options[0];
  select.replaceChildren(premier);
  for (const [valeur, nombre] of valeurs) {
    const o = document.createElement('option');
    o.value = valeur;
    o.textContent = `${libelle(valeur)} (${nombre})`;
    select.append(o);
  }
  select.value = courant;
}

function compter(liste) {
  const m = new Map();
  for (const v of liste) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
}

function filtrer() {
  const q = normaliser($('#f-q').value.trim());
  const qChiffres = q.replace(/\D/g, '');
  const statut = $('#f-statut').value;
  const pays = $('#f-pays').value;
  const stop = $('#f-stop').value;
  return contacts.filter((c) => {
    if (statut && c.statut !== statut) return false;
    if (pays && c.pays !== pays) return false;
    if (stop && c.stop !== (stop === 'oui')) return false;
    if (q) {
      const texte = normaliser(c.nom);
      const chiffres = c.telephone.replace(/\D/g, '');
      if (!texte.includes(q) && !(qChiffres.length >= 3 && (chiffres.includes(qChiffres) || chiffres.includes(qChiffres.replace(/^0/, ''))))) {
        return false;
      }
    }
    return true;
  });
}

function pill(texte, classe) {
  const s = document.createElement('span');
  s.className = `pill ${classe}`;
  s.textContent = texte;
  return s;
}

function cellule(contenu, className) {
  const td = document.createElement('td');
  if (contenu instanceof Node) td.append(contenu);
  else td.textContent = contenu;
  if (className) td.className = className;
  return td;
}

function ligne(c) {
  const tr = document.createElement('tr');
  const nom = nomAffiche(c);
  const tdNom = cellule(nom || '—', nom ? '' : 'muted');


  const statut = document.createElement('div');
  statut.className = 'pills';
  statut.append(pill(STATUTS[c.statut], c.statut === 'membre' ? 'pill-membre' : 'pill-contact'));
  if (c.stop) statut.append(pill('STOP', 'pill-stop'));

  const action = document.createElement('td');
  action.className = 'right';
  const btn = document.createElement('button');
  btn.className = 'btn btn-sm';
  btn.textContent = 'Modifier';
  btn.addEventListener('click', () => ouvrirEdition(c));
  action.append(btn);

  tr.append(
    tdNom,
    cellule(telLisible(c.telephone), 'tel'),
    cellule(nomPays(c.pays)),
    cellule(statut),
    action
  );
  return tr;
}

// Reprend la sélection dans la page Messages (statut, France ou non)
function lienMessages() {
  const params = new URLSearchParams();
  for (const statut of $('#f-statut').value ? [$('#f-statut').value] : Object.keys(STATUTS)) params.append('statut', statut);
  if ($('#f-pays').value !== 'FR') params.set('france', '0');
  return `/admin/messages?${params}`;
}

function afficher() {
  selection = filtrer();
  const tbody = $('#rows');
  tbody.replaceChildren(...pager.decouper(selection).map(ligne));
  $('#empty').hidden = selection.length > 0;
  const n = selection.length;
  const stop = selection.filter((c) => c.stop).length;
  $('#selection').textContent =
    `${n} contact${n > 1 ? 's' : ''} dans la sélection` +
    (n < contacts.length ? ` sur ${contacts.length}` : '') +
    (stop ? ` · dont ${stop} STOP, qui ne recevront pas de SMS` : '') + '.';
  $('#btn-ecrire').href = lienMessages();
  $('#btn-export').disabled = n === 0;
}

function majStats() {
  const aContacter = contacts.filter((c) => c.statut === 'contact');
  $('#s-total').textContent = contacts.length;
  $('#s-membres').textContent = contacts.filter((c) => c.statut === 'membre').length;
  $('#s-contacter').textContent = aContacter.length;
  $('#s-contacter-fr').textContent = aContacter.filter((c) => c.pays === 'FR').length;
  $('#s-stop').textContent = contacts.filter((c) => c.stop).length;

  remplirSelect($('#f-pays'), compter(contacts.map((c) => c.pays)), nomPays);
}

async function charger() {
  contacts = await api('/api/contacts');
  contacts.sort((a, b) =>
    (a.statut === 'membre' ? 0 : 1) - (b.statut === 'membre' ? 0 : 1) ||
    (nomAffiche(a) ? 0 : 1) - (nomAffiche(b) ? 0 : 1) ||
    nomAffiche(a).replace(/^~/, '').localeCompare(nomAffiche(b).replace(/^~/, ''), 'fr')
  );
  majStats();
  afficher();
}

function viderFiltres() {
  for (const sel of FILTRES) $(sel).value = '';
}

const PRESETS = {
  tous: {},
  membres: { '#f-statut': 'membre' },
  'a-contacter': { '#f-statut': 'contact' },
  'a-contacter-fr': { '#f-statut': 'contact', '#f-pays': 'FR' },
  stop: { '#f-stop': 'oui' },
};

// --- Modification ---
function ouvrirEdition(c) {
  enEdition = c;
  const form = $('#edit-form');
  form.nom.value = c.nom;
  form.statut.value = c.statut;
  $('#edit-tel').textContent = `${telLisible(c.telephone)} · ${nomPays(c.pays)}`;
  $('#edit-error').hidden = true;
  $('#edit').showModal();
}

$('#edit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  try {
    await api(`/api/contacts/${encodeURIComponent(enEdition.telephone)}`, {
      method: 'PATCH',
      body: JSON.stringify({ nom: form.nom.value, statut: form.statut.value }),
    });
    $('#edit').close();
    charger();
  } catch (err) {
    $('#edit-error').textContent = err.message;
    $('#edit-error').hidden = false;
  }
});

$('#edit-cancel').addEventListener('click', () => $('#edit').close());

$('#edit-delete').addEventListener('click', () => {
  $('#confirm-text').textContent =
    `Retirer ${nomAffiche(enEdition) || telLisible(enEdition.telephone)} de la liste des contacts ?`;
  $('#confirm').showModal();
});

$('#confirm-no').addEventListener('click', () => $('#confirm').close());
$('#confirm-yes').addEventListener('click', async () => {
  await api(`/api/contacts/${encodeURIComponent(enEdition.telephone)}`, { method: 'DELETE' });
  $('#confirm').close();
  $('#edit').close();
  charger();
});

// --- Export ---
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
// Empêche Excel d'interpréter un nom comme une formule
const csvText = (v) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

$('#btn-export').addEventListener('click', () => {
  const entetes = ['Nom', 'Téléphone', 'Pays', 'Statut', 'STOP'];
  const lignes = selection.map((c) => [
    csvText(nomAffiche(c)),
    c.telephone,
    nomPays(c.pays),
    STATUTS[c.statut],
    c.stop ? 'Oui' : 'Non',
  ]);
  const csv = [entetes, ...lignes].map((l) => l.map(csvCell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([`﻿${csv}\r\n`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `contacts-cenacle-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// --- Import ---
// Lecture d'un CSV simple (séparateur ; ou ,, guillemets doublés)
function lireCsv(texte) {
  texte = texte.replace(/^﻿/, '');
  const premiere = texte.split(/\r?\n/, 1)[0];
  const sep = (premiere.match(/;/g)?.length ?? 0) >= (premiere.match(/,/g)?.length ?? 0) ? ';' : ',';
  const lignes = [];
  let champ = '';
  let ligneCourante = [];
  let guillemets = false;
  for (let i = 0; i < texte.length; i++) {
    const ch = texte[i];
    if (guillemets) {
      if (ch === '"' && texte[i + 1] === '"') { champ += '"'; i++; }
      else if (ch === '"') guillemets = false;
      else champ += ch;
    } else if (ch === '"') guillemets = true;
    else if (ch === sep) { ligneCourante.push(champ); champ = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texte[i + 1] === '\n') i++;
      ligneCourante.push(champ);
      lignes.push(ligneCourante);
      ligneCourante = [];
      champ = '';
    } else champ += ch;
  }
  if (champ || ligneCourante.length) lignes.push([...ligneCourante, champ]);
  return lignes.filter((l) => l.some((c) => c.trim()));
}

function analyserImport(lignes) {
  const entetes = lignes[0].map((h) => normaliser(h).trim());
  const col = (...noms) => entetes.findIndex((h) => noms.some((n) => h.includes(n)));
  const iTel = col('tel', 'phone', 'numero', 'mobile');
  if (iTel < 0) throw new Error('Colonne « Téléphone » introuvable dans la première ligne du fichier.');
  const iNom = col('nom', 'name');
  return lignes.slice(1).map((l) => ({
    telephone: l[iTel] ?? '',
    nom: iNom >= 0 ? l[iNom] ?? '' : '',
  }));
}

$('#btn-import').addEventListener('click', () => {
  $('#import-form').reset();
  lignesImport = [];
  $('#import-preview').textContent = '';
  $('#import-error').hidden = true;
  $('#import-go').disabled = true;
  $('#import').showModal();
});

$('#import-cancel').addEventListener('click', () => $('#import').close());

$('#import-file').addEventListener('change', async (e) => {
  $('#import-error').hidden = true;
  $('#import-go').disabled = true;
  const fichier = e.currentTarget.files[0];
  if (!fichier) return;
  try {
    lignesImport = analyserImport(lireCsv(await fichier.text()));
    $('#import-preview').textContent =
      `${lignesImport.length} ligne${lignesImport.length > 1 ? 's' : ''} lue${lignesImport.length > 1 ? 's' : ''}` +
      ` · ${lignesImport.filter((l) => l.nom.trim()).length} avec un nom.`;
    $('#import-go').disabled = lignesImport.length === 0;
  } catch (err) {
    $('#import-error').textContent = err.message;
    $('#import-error').hidden = false;
  }
});

$('#import-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#import-go');
  btn.disabled = true;
  try {
    const bilan = await api('/api/contacts/import', {
      method: 'POST',
      body: JSON.stringify({ lignes: lignesImport, statut: $('#import-statut').value }),
    });
    $('#import-preview').textContent =
      `Import terminé : ${bilan.ajoutes} ajouté(s), ${bilan.misAJour} mis à jour, ` +
      `${bilan.identiques} déjà à jour, ${bilan.invalides} numéro(s) invalide(s) ignoré(s).`;
    lignesImport = [];
    charger();
  } catch (err) {
    $('#import-error').textContent = err.message;
    $('#import-error').hidden = false;
    btn.disabled = false;
  }
});

// --- Filtres ---
for (const sel of FILTRES) {
  $(sel).addEventListener('input', () => {
    pager.revenirAuDebut();
    afficher();
  });
}
$('#f-reset').addEventListener('click', () => {
  viderFiltres();
  pager.revenirAuDebut();
  afficher();
});
for (const btn of document.querySelectorAll('[data-preset]')) {
  btn.addEventListener('click', () => {
    viderFiltres();
    for (const [sel, valeur] of Object.entries(PRESETS[btn.dataset.preset])) $(sel).value = valeur;
    pager.revenirAuDebut();
    afficher();
  });
}

charger();
