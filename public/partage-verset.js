// Partage et téléchargement du « pain de vie » sous forme d'image.

const W = 1080;
const H = 1350; // format portrait 4:5 (WhatsApp, Instagram, Facebook)
const COLORS = { bg: '#faf6ec', card: '#fdf9ee', gold: '#c9a227', goldDark: '#a67c00', brown: '#7a4a1e', text: '#3b2410' };
const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

let logoPromise;
function loadLogo() {
  logoPromise ??= new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = '/logo.png';
  });
  return logoPromise;
}

function wrap(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const word of text.split(/ +/)) { // les espaces insécables lient les mots
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function versetImage(verset) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Fond et cadre doré
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(64, 64, W - 128, H - 128);
  ctx.strokeStyle = COLORS.gold;
  ctx.lineWidth = 6;
  ctx.strokeRect(48, 48, W - 96, H - 96);
  ctx.lineWidth = 2;
  ctx.strokeRect(64, 64, W - 128, H - 128);

  // Logo
  const logo = await loadLogo();
  let y = 120;
  if (logo) {
    const h = 190;
    const w = (logo.naturalWidth / logo.naturalHeight) * h;
    ctx.drawImage(logo, (W - w) / 2, y, w, h);
    y += h + 50;
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // Titre
  ctx.fillStyle = COLORS.goldDark;
  ctx.font = `700 34px ${SANS}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
  ctx.fillText('VOTRE PAIN DE VIE', W / 2, y);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

  // Verset : taille de police ajustée pour tenir dans la zone
  const top = y + 50;
  const bottom = H - 300;
  const maxWidth = W - 240;
  const text = guillemets(verset.texte);
  let size = 60;
  let lines;
  let lineHeight;
  for (;;) {
    ctx.font = `italic ${size}px ${SERIF}`;
    lines = wrap(ctx, text, maxWidth);
    lineHeight = size * 1.42;
    if (lines.length * lineHeight <= bottom - top || size <= 30) break;
    size -= 2;
  }
  ctx.fillStyle = COLORS.text;
  let ty = top + (bottom - top - lines.length * lineHeight) / 2 + size;
  for (const l of lines) {
    ctx.fillText(l, W / 2, ty);
    ty += lineHeight;
  }

  // Référence
  ctx.fillStyle = COLORS.brown;
  ctx.font = `600 42px ${SANS}`;
  ctx.fillText(verset.reference, W / 2, bottom + 70);

  // Séparateur et pied de page
  ctx.strokeStyle = COLORS.gold;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 90, H - 175);
  ctx.lineTo(W / 2 + 90, H - 175);
  ctx.stroke();
  ctx.fillStyle = COLORS.goldDark;
  ctx.font = `italic 36px ${SERIF}`;
  ctx.fillText('Vigile de Gloire 2026', W / 2, H - 110);

  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

function fileName(verset) {
  const slug = verset.reference
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  return `pain-de-vie-${slug}.png`;
}

export function guillemets(texte) {
  return `«\u00a0${texte.trim().replace(/ +(\S+)$/, '\u00a0$1')}\u00a0»`;
}

function shareText(verset) {
  return `« ${verset.texte} »\n${verset.reference}\n\nMon pain de vie — Vigile de Gloire 2026\n${location.origin}`;
}

export async function telechargerVerset(verset) {
  const blob = await versetImage(verset);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(verset);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Renvoie un message à afficher, ou '' si rien à signaler.
export async function partagerVerset(verset) {
  const text = shareText(verset);
  try {
    if (navigator.share) {
      const blob = await versetImage(verset);
      const file = new File([blob], fileName(verset), { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text });
      } else {
        await navigator.share({ title: 'Mon pain de vie', text });
      }
      return '';
    }
    await navigator.clipboard.writeText(text);
    return 'Verset copié : vous pouvez le coller dans un message.';
  } catch (err) {
    if (err?.name === 'AbortError') return ''; // partage annulé par l'utilisateur
    return 'Le partage n’est pas disponible ici. Utilisez le bouton « Télécharger ».';
  }
}
