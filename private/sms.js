// Règles SMS partagées entre le serveur et la page Messages.

// Alphabet GSM 03.38 : un SMS en contient 160. Un seul caractère hors de cette liste
// (’ « » ê ç emoji…) fait passer tout le message en Unicode : 70 caractères par SMS.
const GSM_BASE =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
  '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENSION = '^{}\\[~]|€\f'; // comptent pour 2 caractères

// Place réservée à la mention de désinscription (« STOP au … ») ajoutée par le prestataire
export const RESERVE_STOP = 20;
export const MAX_SMS = 6;

export function infosSms(texte) {
  const caracteres = [...texte];
  const horsGsm = [...new Set(caracteres.filter((c) => !GSM_BASE.includes(c) && !GSM_EXTENSION.includes(c)))];
  const unicode = horsGsm.length > 0;
  const unites = unicode
    ? caracteres.reduce((n, c) => n + (c.codePointAt(0) > 0xffff ? 2 : 1), 0)
    : caracteres.reduce((n, c) => n + (GSM_EXTENSION.includes(c) ? 2 : 1), 0);
  const total = unites + RESERVE_STOP;
  const parSms = unicode ? 70 : 160;
  const parSmsLong = unicode ? 67 : 153;
  const sms = total <= parSms ? 1 : Math.ceil(total / parSmsLong);
  // Caractères encore disponibles avant de passer au SMS suivant
  const restants = (sms === 1 ? parSms : sms * parSmsLong) - total;
  return { caracteres: caracteres.length, sms, unicode, horsGsm, restants };
}

const REMPLACEMENTS = {
  '’': "'", '‘': "'", 'ʼ': "'", '`': "'",
  '“': '"', '”': '"', '«': '"', '»': '"',
  '…': '...', '–': '-', '—': '-', '•': '-',
  ' ': ' ', ' ': ' ', ' ': ' ',
  'œ': 'oe', 'Œ': 'OE',
  'â': 'a', 'ê': 'e', 'î': 'i', 'ô': 'o', 'û': 'u',
  'ë': 'e', 'ï': 'i', 'ÿ': 'y', 'ç': 'c',
  'Â': 'A', 'Ê': 'E', 'Î': 'I', 'Ô': 'O', 'Û': 'U', 'È': 'E', 'À': 'A', 'Ë': 'E', 'Ï': 'I', 'Ù': 'U',
};

// Remplace les caractères qui font passer le message en Unicode par leur équivalent standard.
export function versGsm(texte) {
  return [...texte].map((c) => REMPLACEMENTS[c] ?? c).join('');
}

// Numéro au format international sans espaces (+33612345678), ou null s'il est inutilisable.
// Les numéros du formulaire sont déjà au format « +33 612345678 ».
export function normaliserTelephone(brut) {
  let s = String(brut ?? '').replace(/[\s().-]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (/^0\d{9}$/.test(s)) s = `+33${s.slice(1)}`; // numéro français saisi sans indicatif
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}
