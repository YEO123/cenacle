// Pagination partagée des tableaux de l'admin.
// Usage : const pager = creerPagination(element, afficher) ; puis dans afficher() : pager.decouper(liste).
function creerPagination(conteneur, auChangement, tailles = [20, 50, 100]) {
  let page = 1;
  let taille = tailles[0];
  let total = 0;
  const nbPages = () => Math.max(1, Math.ceil(total / taille));

  conteneur.classList.add('pager');
  conteneur.innerHTML = `
    <span class="pager-info"></span>
    <div class="pager-nav">
      <button type="button" class="btn btn-sm" data-page="premiere" aria-label="Première page">«</button>
      <button type="button" class="btn btn-sm" data-page="precedente">‹ Précédent</button>
      <span class="pager-pos"></span>
      <button type="button" class="btn btn-sm" data-page="suivante">Suivant ›</button>
      <button type="button" class="btn btn-sm" data-page="derniere" aria-label="Dernière page">»</button>
    </div>
    <label class="pager-size">Lignes par page
      <select>${tailles.map((t) => `<option value="${t}">${t}</option>`).join('')}</select>
    </label>`;

  conteneur.querySelector('select').addEventListener('change', (e) => {
    taille = Number(e.target.value);
    page = 1;
    auChangement();
  });

  conteneur.addEventListener('click', (e) => {
    const bouton = e.target.closest('[data-page]');
    if (!bouton) return;
    const cible = { premiere: 1, precedente: page - 1, suivante: page + 1, derniere: nbPages() }[bouton.dataset.page];
    page = Math.min(Math.max(1, cible), nbPages());
    auChangement();
    // Remonte en haut du tableau si on l'a fait défiler
    const carte = conteneur.closest('.card');
    if (carte && carte.getBoundingClientRect().top < 0) carte.scrollIntoView({ block: 'start' });
  });

  return {
    // Renvoie les lignes de la page courante et met à jour les boutons
    decouper(liste) {
      total = liste.length;
      page = Math.min(page, nbPages());
      const debut = (page - 1) * taille;
      conteneur.hidden = total === 0;
      conteneur.querySelector('.pager-info').textContent =
        `${debut + 1}–${Math.min(debut + taille, total)} sur ${total}`;
      conteneur.querySelector('.pager-pos').textContent = `Page ${page} / ${nbPages()}`;
      const debutAtteint = page === 1;
      const finAtteinte = page === nbPages();
      for (const [nom, inactif] of [['premiere', debutAtteint], ['precedente', debutAtteint], ['suivante', finAtteinte], ['derniere', finAtteinte]]) {
        conteneur.querySelector(`[data-page="${nom}"]`).disabled = inactif;
      }
      return liste.slice(debut, debut + taille);
    },
    // À appeler quand la recherche ou un filtre change
    revenirAuDebut() {
      page = 1;
    },
  };
}
