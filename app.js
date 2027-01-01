// Interface de l'appli : affichage et gestes. Aucun calcul ici : tout passe par calculs.js.
import * as C from "./calculs.js";
import * as S from "./stockage.js";

const $ = (s, r = document) => r.querySelector(s);
// Texte vers HTML. Espaces insécables du français : jamais « ; », « : », « % » ou une unité seuls en début de ligne.
const esc = (s) => String(s ?? "").replace(/« /g, "«\u00a0").replace(/ (?=[»;:!?%])/g, "\u00a0").replace(/(\d) (?=(?:kcal|[mµk]?g|L|min|jours?)\b)/g, "$1\u00a0").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const ONGLETS = ["aliments", "journal", "bilan", "activite", "poids"];
const GROUPES_BILAN = [
  { groupe: "macros", titre: "Macros" },
  { groupe: "aliments", titre: "Familles d'aliments" },
  { groupe: "omega", titre: "Oméga" },
  { groupe: "vitamines", titre: "Vitamines" },
  { groupe: "mineraux", titre: "Minéraux" },
];
const LIBELLE_TYPE = { min: "À atteindre", max: "À ne pas dépasser", fourchette: "Fourchette", egal: "Objectif" };

let foods, refs, activite, explications, parId, nutParCle;
let etat, historique;
// Champs saisis au clavier : bornes de validation (lues par calculs.lireSaisie).
const CHAMPS = {
  sante: { min: 0, max: 10000 },
  hier: { min: 0, max: 10000 },
  poids: { min: 30, max: 300 },
};
const icone = (dessin, classe = "") => `<svg viewBox="0 0 24 24" aria-hidden="true"${classe && ` class="${classe}"`}>${dessin}</svg>`;
const CROIX = icone('<path d="M6 6l12 12M18 6L6 18"/>');
const INFO = icone('<circle cx="12" cy="12" r="9.2"/><path d="M12 11v5.5M12 7.6v.1"/>');
const COCHE = icone('<path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/>');

const ui = { bilanVue: "jour", lundi: null, saisie: {}, onglet: "aliments", replies: new Set(), ouvert: null, poids: null, manquantsOuverts: new Set() };

// ---------- Démarrage ----------

async function demarrer() {
  const charger = (f) => fetch(f).then((r) => (r.ok ? r.json() : Promise.reject(new Error(f))));
  [foods, refs, activite, explications] = await Promise.all(["donnees/foods.json", "donnees/references.json", "donnees/activite.json", "donnees/explications.json"].map(charger));
  parId = C.indexAliments(foods);
  nutParCle = Object.fromEntries(foods.nutriments.map((n) => [n.cle, n]));

  $("#bandeau-stockage").hidden = S.testerStockage();
  etat = S.chargerEtat(activite.masse_grasse_pct_defaut);
  historique = S.chargerHistorique();
  verifierJour(false);
  ui.poids = derniereKg() ?? 70;

  $(".chargement")?.remove();
  rendreAliments();
  const h = location.hash.slice(1);
  allerOnglet(ONGLETS.includes(h) ? h : "aliments", false);
  rafraichir();

  document.addEventListener("click", surClic);
  brancherGestes();
  // Champs : enregistrement au « change » (perte du focus ou Entrée) ; Entrée ferme le clavier.
  document.addEventListener("change", (e) => e.target.dataset?.champ && surSaisie(e.target));
  document.addEventListener("keydown", (e) => e.key === "Enter" && e.target.dataset?.champ && e.target.blur());
  // Champ « grammes » d'un aliment : Entrée ajoute (le clavier reste ouvert pour un autre ajout).
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.dataset?.grammes) {
      e.preventDefault();
      verifierJour();
      ajouterGrammes(e.target.dataset.grammes);
    }
  });
  // Éléments role="button" (lignes du Bilan) : Entrée et Espace comme un toucher.
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.getAttribute?.("role") === "button" && e.target.dataset.act) {
      e.preventDefault();
      e.target.click();
    }
  });
  // Remise à zéro à minuit : au retour au premier plan, au retour depuis le cache de navigation, et toutes les 30 s.
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && verifierJour());
  window.addEventListener("pageshow", () => verifierJour());
  setInterval(() => verifierJour(), 30000);

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

// L'historique d'abord : si la place manque à minuit, la veille reste dans l'état enregistré au lieu de disparaître.
function sauver() {
  S.enregistrerHistorique(historique);
  S.enregistrerEtat(etat);
  $("#bandeau-stockage").hidden = S.stockageDisponible();
}

// Nouveau jour : archive la veille et repart d'une journée vide.
function verifierJour(afficher = true) {
  const r = C.changementDeJour(etat, historique, new Date());
  if (!r) return;
  etat = r.etat;
  historique = r.historique;
  ui.saisie = {}; // une saisie refusée la veille ne reste pas affichée
  sauver();
  if (afficher) {
    cacherToast(); // un « Annuler » de la veille ne doit pas agir sur la nouvelle journée
    rafraichir();
  }
}

// ---------- Mouvement ----------
// Un mouvement répond à un geste et ne remplace jamais l'action : l'état change d'abord, l'animation suit.

const calme = () => matchMedia("(prefers-reduced-motion: reduce)").matches; // réglage « Réduire les animations »
const SORTIE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

// Déplie ou replie un bloc en douceur ; repartir dans l'autre sens en cours de route ne saute pas.
function deplier(zone, ouvrir, anime = true) {
  const avant = zone.hidden ? 0 : zone.offsetHeight;
  zone.mouvement?.cancel();
  zone.hidden = false;
  if (!anime || calme()) return void (zone.hidden = !ouvrir);
  const cadre = (h, opacity) => ({ height: `${h}px`, opacity, overflow: "hidden" });
  zone.mouvement = zone.animate([cadre(avant, ouvrir ? 0 : 1), cadre(ouvrir ? zone.offsetHeight : 0, ouvrir ? 1 : 0)], { duration: 300, easing: SORTIE });
  zone.mouvement.onfinish = () => (zone.hidden = !ouvrir);
}

// L'écran vient d'être redessiné dans son nouvel état : on remet l'ancien un instant pour que la transition CSS se joue.
function rejouer(el, ancien, nouveau) {
  ancien(el);
  void el.offsetWidth;
  nouveau(el);
}

// Le nombre défile de l'ancienne valeur à la nouvelle. data-total porte tout de suite la valeur exacte.
function compter(el, vers, unite) {
  const de = Number(el.dataset.total);
  el.dataset.total = String(vers);
  const tour = (el.tour = (el.tour || 0) + 1); // un nouvel ajout remplace le défilement en cours
  if (de === vers || calme()) return void (el.textContent = C.formater(vers, unite));
  const debut = performance.now();
  const pas = () => {
    if (el.tour !== tour) return;
    const k = Math.min(1, (performance.now() - debut) / 500);
    el.textContent = C.formater(k === 1 ? vers : de + (vers - de) * (1 - (1 - k) ** 3), unite);
    if (k < 1) requestAnimationFrame(pas);
  };
  pas();
}

// L'emoji de l'aliment file du bouton touché jusqu'à l'onglet Journal.
function envoler(bouton, emoji) {
  if (!bouton || calme()) return;
  const but = $('.onglets [data-onglet="journal"] svg');
  const centre = (el) => ((r) => [r.left + r.width / 2 - 24, r.top + r.height / 2 - 24])(el.getBoundingClientRect());
  const [x0, y0] = centre(bouton), [x1, y1] = centre(but);
  const cx = x0 + (x1 - x0) * 0.4, cy = Math.min(y0, y1) - 70;
  const vol = document.createElement("span");
  vol.className = "vol";
  vol.setAttribute("aria-hidden", "true");
  vol.textContent = emoji;
  document.body.append(vol);
  const images = Array.from({ length: 17 }, (_, i) => {
    const k = i / 16, u = 1 - k;
    return { transform: `translate(${u * u * x0 + 2 * u * k * cx + k * k * x1}px, ${u * u * y0 + 2 * u * k * cy + k * k * y1}px) scale(${1 - 0.6 * k * k})`, opacity: k === 1 ? 0.3 : 1 };
  });
  vol.animate(images, { duration: 600, easing: "cubic-bezier(0.45, 0, 0.55, 1)" }).onfinish = () => {
    vol.remove();
    but.animate([{ transform: "none" }, { transform: "scale(1.28)" }, { transform: "none" }], { duration: 320, easing: SORTIE });
  };
}

// ---------- Calculs du moment ----------

const derniereKg = () => C.poidsDuJour(etat.pesees, "9999-12-31");
function contexte() {
  const poids = C.poidsDuJour(etat.pesees, etat.jour);
  const dep = C.depense(activite, poids, etat.reglages.masseGrasse, etat.activite);
  return { poids, dep, t: C.totaux(etat.journal, foods) };
}

function rafraichir() {
  // Les blocs <details> ouverts restent ouverts après le nouvel affichage.
  const ouverts = [...document.querySelectorAll("details[data-garde][open]")].map((d) => d.dataset.garde);
  const actif = document.activeElement?.dataset?.champ ? document.activeElement.id : null; // garder le champ en cours
  const ctx = contexte();
  rendreEntete(ctx);
  rendreJournal();
  rendreBilan(ctx);
  rendreActivite(ctx);
  rendrePoids();
  for (const g of ouverts) $(`details[data-garde="${g}"]`)?.setAttribute("open", "");
  if (actif) $(`#${actif}`)?.focus();
  const rappel = C.rappelPesee(etat.jour, etat.pesees);
  for (const id of ["#rappel-aliments", "#rappel-poids"]) $(id).hidden = !rappel;
  for (const p of document.querySelectorAll("[data-bu]")) {
    const litres = etat.journal.reduce((s, e) => s + (e.alimentId === p.dataset.bu ? e.quantite : 0), 0);
    p.hidden = !litres;
    p.textContent = `Bu aujourd'hui : ${C.libelleQuantite(parId[p.dataset.bu], litres)}`;
  }
}

// Champ de saisie avec unité et message d'erreur. Le texte invalide reste affiché tant qu'il n'est pas corrigé.
function champ(id, cle, libelle, valeur, mode, unite) {
  const err = ui.saisie[cle];
  const texte = err ? err.texte : String(valeur).replace(".", ",");
  return `<label class="champ" for="${id}"><span class="champ-nom">${libelle}</span>
    <span class="champ-boite"><input id="${id}" data-champ="${cle}" data-valeur="${valeur}" type="text" inputmode="${mode}" enterkeyhint="done" autocomplete="off" spellcheck="false" value="${esc(texte)}" aria-invalid="${!!err}" aria-describedby="${id}-err"><span class="champ-unite">${unite}</span></span>
    <span class="champ-erreur" id="${id}-err" role="alert"${err ? "" : " hidden"}>${err ? esc(err.message) : ""}</span></label>`;
}

// Valide un champ ; valeur valide : enregistrée ; invalide : message sous le champ, rien n'est touché.
function surSaisie(input) {
  const cle = input.dataset.champ;
  const r = C.lireSaisie(input.value, CHAMPS[cle]);
  if (r.erreur) {
    ui.saisie[cle] = { texte: input.value, message: r.erreur };
    input.setAttribute("aria-invalid", "true");
    const m = $(`#${input.id}-err`);
    m.textContent = r.erreur;
    m.hidden = false;
    return false;
  }
  delete ui.saisie[cle];
  input.setAttribute("aria-invalid", "false");
  $(`#${input.id}-err`).hidden = true;
  input.dataset.valeur = r.valeur;
  input.value = String(r.valeur).replace(".", ",");
  if (cle === "poids") {
    ui.poids = r.valeur;
    return true;
  }
  // La valeur va à la journée affichée, même si minuit vient de passer ; le changement de jour se fait après.
  (cle === "hier" ? hier() : etat).activite.sante = r.valeur;
  sauver();
  verifierJour();
  const ctx = contexte();
  rendreEntete(ctx);
  rendreBilan(ctx);
  $("#a-depense-carte").innerHTML = htmlDepense(ctx.dep);
  $("#avis-sante").hidden = !santeElevee(ctx.dep);
  $("#vraie-depense").innerHTML = htmlVraieDepense();
  return true;
}

// Journée d'hier dans l'historique (undefined si l'appli n'a rien archivé pour hier).
const hier = () => historique.filter((h) => h.motif === "minuit" && h.jour === C.decalerJour(etat.jour, -1)).at(-1);
// Des calories actives au niveau du repos : sans doute le total de la journée recopié à la place.
const santeElevee = (dep) => !!dep && [etat, hier()].some((j) => j?.activite.sante >= dep.repos);

// ---------- Onglets ----------

function allerOnglet(nom, haut = true) {
  const deja = ui.onglet === nom; // retoucher l'onglet ouvert remonte en douceur
  ui.onglet = nom;
  for (const o of ONGLETS) $(`#vue-${o}`).hidden = o !== nom;
  document.querySelectorAll(".onglets button").forEach((b) => b.setAttribute("aria-current", b.dataset.onglet === nom ? "page" : "false"));
  history.replaceState(null, "", "#" + nom);
  if (haut) window.scrollTo({ top: 0, behavior: deja && !calme() ? "smooth" : "instant" });
}

// ---------- En-tête ----------

function rendreEntete({ t, dep }) {
  const pose = (id, cle, unite) => {
    const el = $(id);
    compter(el, t[cle].total, unite);
    el.classList.toggle("est-incomplet", t[cle].incomplet);
  };
  pose("#e-kcal", "energie", "kcal");
  pose("#e-proteines", "proteines", "g");
  pose("#e-glucides", "glucides", "g");
  pose("#e-lipides", "lipides", "g");
  $("#e-depense").textContent = dep ? `/ ${C.formater(dep.total, "kcal")} estimées` : "";
  const cles = ["energie", "proteines", "glucides", "lipides"];
  $("#e-incomplet").hidden = !cles.some((c) => t[c].incomplet);
  const part = dep ? Math.min(100, (t.energie.total / dep.total) * 100) : 0;
  $("#e-anneau").style.strokeDashoffset = 100 - part;
  $("#e-anneau").classList.toggle("nul", part === 0);
}

// ---------- Aliments ----------

function rendreAliments() {
  const html = foods.categories
    .map((cat) => {
      const als = foods.aliments.filter((a) => a.categorie === cat);
      return `<section class="categorie" data-cat="${esc(cat)}">
        <button class="cat-tete" data-act="categorie" data-cat="${esc(cat)}" aria-expanded="true">
          <span>${esc(cat)}</span><span class="chevron" aria-hidden="true"></span></button>
        <div class="cat-corps">${als.map(htmlAliment).join("")}</div></section>`;
    })
    .join("");
  $("#vue-aliments").innerHTML = `<div class="titre-rang"><h2 class="titre">Aliments</h2>
      <div class="cherche" role="search"><button data-act="chercher" aria-label="Chercher un aliment" aria-expanded="false">${icone('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20"/>', "c-loupe")}${icone('<path d="M6 6l12 12M18 6L6 18"/>', "c-croix")}</button>
        <input id="cherche" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Chercher un aliment" aria-label="Chercher un aliment"></div></div>
    ${RAPPEL.replace("RAPPEL_ID", "rappel-aliments")}${html}<p id="cherche-rien" class="vide" role="status" hidden>Aucun aliment ne correspond.</p>`;
}

// Recherche : la loupe s'élargit en champ ; les aliments se filtrent à chaque lettre, sans tenir compte des accents.
function basculerRecherche(ouvrir) {
  $(".titre-rang").classList.toggle("ouvert", ouvrir);
  const b = $('[data-act="chercher"]');
  b.setAttribute("aria-expanded", String(ouvrir));
  b.setAttribute("aria-label", ouvrir ? "Fermer la recherche" : "Chercher un aliment");
  const champ = $("#cherche");
  if (ouvrir) return champ.focus();
  champ.blur();
  champ.value = "";
  filtrer("");
}

const sansAccent = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe");
function filtrer(texte) {
  const mots = sansAccent(texte).split(/\s+/).filter(Boolean);
  let trouves = 0;
  for (const cat of document.querySelectorAll(".categorie")) {
    let n = 0;
    for (const el of cat.querySelectorAll(".aliment")) {
      const nom = sansAccent(parId[el.dataset.id].nom);
      el.hidden = !mots.every((m) => nom.includes(m));
      if (!el.hidden) n++;
    }
    cat.hidden = n === 0;
    // Une catégorie repliée s'ouvre le temps de la recherche.
    cat.querySelector(".cat-corps").hidden = !mots.length && cat.querySelector(".cat-tete").getAttribute("aria-expanded") === "false";
    trouves += n;
  }
  $("#cherche-rien").hidden = trouves > 0;
}

// Rappel du lundi : une pesée par semaine, le lundi matin. Un toucher mène à l'onglet Poids.
const RAPPEL = '<button class="rappel" id="RAPPEL_ID" data-act="onglet" data-onglet="poids" hidden>Lundi : pense à te peser ce matin.</button>';

// Champ clavier en grammes (en litres pour l'eau) : ajout à la touche Entrée ou au bouton « Ajouter » (jamais à la perte du focus).
function champGrammes(a) {
  const [unite, nom] = a.unite === "L" ? ["L", "Litres"] : ["g", "Grammes"];
  return `<div class="ajout-g">
      <label class="champ" for="g-${a.id}"><span class="visuellement-cache">${nom} : ${esc(a.nom)}</span>
        <span class="champ-boite"><input id="g-${a.id}" data-grammes="${a.id}" type="text" inputmode="decimal" enterkeyhint="done" autocomplete="off" spellcheck="false" placeholder="Autre quantité" aria-describedby="g-${a.id}-err"><span class="champ-unite">${unite}</span></span></label>
      <button class="btn btn-principal" data-act="ajouter-g" data-id="${a.id}">Ajouter</button>
    </div>
    <span class="champ-erreur" id="g-${a.id}-err" role="alert" hidden></span>`;
}

function htmlAliment(a) {
  const boutons = a.quantites.map((q) => `<button class="q" data-act="ajouter" data-id="${a.id}" data-q="${q}">${esc(C.libelleQuantite(a, q))}</button>`);
  if (a.ajustement_g) boutons.push(`<button class="q q-ajust" data-act="ajouter" data-id="${a.id}" data-q="${a.ajustement_g}">+${a.ajustement_g} g</button>`);
  // Aliment en pièces : onglets « Pièces | Grammes » ; en grammes ou en litres : ses boutons puis le champ.
  const panneau =
    a.unite === "g" || a.unite === "L"
      ? `<div class="grille-q">${boutons.join("")}</div>${champGrammes(a)}${a.unite === "L" ? `<p class="aide bu" data-bu="${a.id}" role="status" hidden></p>` : ""}`
      : `<div class="segment segment-q" role="group" aria-label="Unité">
          <button data-act="mode-q" data-id="${a.id}" data-mode="pieces" aria-pressed="true">Pièces</button>
          <button data-act="mode-q" data-id="${a.id}" data-mode="grammes" aria-pressed="false">Grammes</button></div>
        <div class="q-pieces">${a.tailles ? selecteurTaille(a) : ""}<div class="grille-q">${boutons.join("")}</div></div>
        <div class="q-grammes" hidden><div class="grille-q">${C.quantitesG(a)
          .map((g) => `<button class="q" data-act="ajouter" data-id="${a.id}" data-q="${g}" data-unite="g">${esc(C.libelleQuantite(a, g, "g"))}</button>`)
          .join("")}</div>${champGrammes(a)}</div>`;
  return `<div class="aliment" data-id="${a.id}"${a.tailles ? ` data-taille="${a.taille_defaut}"` : ""}>
    <div class="al-ligne">
      <button class="al-nom" data-act="aliment" data-id="${a.id}" aria-expanded="false">
        <span class="emoji" aria-hidden="true">${a.icone}</span><span class="al-texte">${esc(a.nom)}${a.a_confirmer ? ' <span class="badge">à confirmer</span>' : ""}</span>
      </button>
      <button class="al-info" data-act="fiche" data-id="${a.id}" aria-label="Fiche : ${esc(a.nom)}">${INFO}</button>
    </div>
    <div class="quantites" hidden><div class="q-corps">${panneau}</div></div>
  </div>`;
}

// Sélecteur de taille (tomates cerises) : le nombre de pièces choisi ensuite prend le poids de cette taille.
function selecteurTaille(a) {
  return `<div class="segment segment-q segment-taille" role="group" aria-label="Taille">${a.tailles
    .map((t) => `<button data-act="taille" data-id="${a.id}" data-taille="${t.id}" aria-pressed="${t.id === a.taille_defaut}">${esc(t.nom)}</button>`)
    .join("")}</div>`;
}

function basculerAliment(id) {
  const el = $(`.aliment[data-id="${id}"]`);
  const poser = (x, ouvrir, anime) => {
    x.classList.toggle("ouvert", ouvrir);
    x.querySelector(".al-nom").setAttribute("aria-expanded", String(ouvrir));
    deplier(x.querySelector(".quantites"), ouvrir, anime);
  };
  const y = el.getBoundingClientRect().top;
  for (const x of document.querySelectorAll(".aliment.ouvert")) {
    // Un panneau situé au-dessus se ferme d'un coup, et la page est recalée : la ligne touchée reste sous le doigt.
    if (x !== el) poser(x, false, x.getBoundingClientRect().top > y);
  }
  window.scrollBy({ top: el.getBoundingClientRect().top - y, behavior: "instant" });
  poser(el, !el.classList.contains("ouvert"));
}

// Ajout au journal. unite "g" pour des grammes sur un aliment en pièces (champ « unite » de l'entrée).
function ajouter(id, q, bouton, unite, taille) {
  const al = parId[id];
  const entree = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), alimentId: id, quantite: q, heure: new Date().toISOString() };
  if (unite === "g" && al.unite !== "g") entree.unite = "g";
  else if (taille && al.tailles) entree.taille = taille;
  etat.journal.push(entree);
  sauver();
  rafraichir();
  bouton?.classList.remove("flash");
  void bouton?.offsetWidth;
  bouton?.classList.add("flash");
  envoler(bouton, al.icone);
  toast(`Ajouté : ${libelleEntree(al, q, entree.unite, entree.taille)}`, () => {
    etat.journal = etat.journal.filter((e) => e.id !== entree.id);
    sauver();
    rafraichir();
  });
}

const libelleEntree = (al, q, unite = al.unite, taille) =>
  unite === "g" ? `${C.libelleQuantite(al, q, "g")} de ${al.nom}` : taille ? C.libelleQuantite(al, q, unite, taille) : `${C.libelleQuantite(al, q)} · ${al.nom}`;

// Ajout depuis le champ : validé (1 à 5 000 g, 0,05 à 10 L), sinon message sous le champ et rien d'ajouté.
function ajouterGrammes(id) {
  const champ = $(`#g-${id}`);
  const err = $(`#g-${id}-err`);
  const litres = parId[id].unite === "L";
  const r = C.lireSaisie(champ.value, litres ? C.SAISIE_LITRES : C.SAISIE_GRAMMES);
  if (r.erreur) {
    err.textContent = r.erreur;
    err.hidden = false;
    champ.setAttribute("aria-invalid", "true");
    return;
  }
  err.hidden = true;
  champ.setAttribute("aria-invalid", "false");
  champ.value = "";
  ajouter(id, r.valeur, $(`[data-act="ajouter-g"][data-id="${id}"]`), litres ? undefined : "g");
}

// ---------- Fiche d'un aliment ----------

// Entrée Ciqual d'un aliment, ou mélange de plusieurs entrées (parts).
const enPourcent = (part) => `${C.formaterNombre(Math.round(part * 1000) / 10)} %`;
function entreeCiqual(a) {
  const date = ` (table du ${esc(foods.table_ciqual.date)})`;
  if (a.ciqual_melange) return `<dt>Entrées Ciqual</dt><dd>Moyenne : ${a.ciqual_melange.map((c) => `${enPourcent(c.part)} de ${c.code} « ${esc(c.nom)} »`).join(", ")}${date}</dd>`;
  return `<dt>Entrée Ciqual</dt><dd>${a.ciqual.code} « ${esc(a.ciqual.nom)} »${date}</dd>`;
}

// Nom de chaque entrée de table citée par un aliment, par code.
const nomsEntrees = (a) => Object.fromEntries([a.ciqual, a.ciqual_melange, a.graisses, Object.values(a.voisins ?? {}), a.bls].flat(2).filter(Boolean).map((e) => [e.code, e.nom]));

// Dates AAAA-MM-JJ d'un texte en JJ/MM/AAAA (les noms de fichiers ne bougent pas).
const enClair = (s) => String(s).replace(/(^|[ («])(\d{4})-(\d\d)-(\d\d)/g, "$1$4/$3/$2");

// Oméga d'un produit à étiquette : d'où ils viennent, et le facteur qui les ramène aux lipides de l'étiquette (tu quand il ne change rien).
function acidesGras(a) {
  const f = a.facteur_acides_gras, arrondi = (x) => C.formaterNombre(Math.round(x * 100) / 100);
  const facteur = f !== undefined && Math.abs(f - 1) >= 0.005 ? ` × ${arrondi(f)}, car l'étiquette donne ${arrondi(a.valeurs.lipides.v)} g de lipides contre ${arrondi(a.lipides_ciqual)} g` : "";
  if (!a.graisses && !facteur) return "";
  const origine = a.graisses
    ? `Oméga calculés sur la recette : ${a.graisses.map((g) => `${enPourcent(g.part)} de « ${g.nom} »`).join(", ")}${facteur && ", le tout"}`
    : "Acides gras de l'entrée Ciqual";
  return `<dt>Acides gras</dt><dd class="fiche-facteur">${esc(`${origine}${facteur}. C'est une estimation${a.graisses ? "" : " : elle suppose que ces graisses ont le même profil que l'entrée Ciqual"}.${facteur && " Les valeurs « / 100 g » ci-dessous sont celles de la table ; les apports en tiennent compte."}`)}</dd>`;
}

function ouvrirFiche(id) {
  const a = parId[id];
  const q0 = a.quantites[0];
  const g0 = C.grammesManges(a, q0);
  const portion = `${C.libelleQuantite(a, q0)}${a.unite !== "L" && (a.unite !== "g" || a.part_comestible !== 1) ? ` (${C.formater(g0, "g")} g mangés)` : ""}`;
  const noms = nomsEntrees(a);
  // Viande pesée avec l'os : la table compte 100 g mangés, la portion des grammes pesés.
  const [manges, peses] = a.part_comestible !== 1 ? [" mangés", " pesés"] : ["", ""];
  const provenance = (val) => {
    if (val.source === "etiquette") return `Étiquette${val.origine ? ` : ${esc(val.origine)}` : ""}${val.date ? ` (${esc(val.date)})` : ""}`;
    if (val.source === "analyse") return `Analyse : ${esc(val.origine)} (lue le ${esc(val.date)})`;
    const entrees = (table) => (val.codes ?? [val.code]).map((c) => `${table}${c} « ${esc(noms[c])} »`).join(", ");
    if (val.source === "bls") return `Table allemande BLS 4.0 : ${entrees("")}`;
    if (val.brut.startsWith("recette")) return `Estimé d'après la recette : ${entrees("Ciqual ")}`;
    const base = val.codes
      ? `moyenne de ${entrees("Ciqual ")}, constituant${val.consts.length > 1 ? "s" : ""} ${[...new Set(val.consts)].join(", ")}`
      : `${entrees("Ciqual ")}, constituant ${val.const}`;
    return val.source === "estime" ? `Estimé : aliment voisin ${base}` : base;
  };
  const lignes = GROUPES_BILAN.filter((g) => g.groupe !== "aliments").map(({ groupe, titre }) => {
    const nuts = foods.nutriments.filter((n) => n.groupe === groupe);
    return `<h3>${titre}</h3>${nuts
      .map((n) => {
        const val = a.valeurs[n.cle];
        const nul = val?.v === null || val?.v === undefined;
        const p100 = esc(C.teneurTable(val, n)); // chiffre officiel, tel qu'écrit dans la table
        const ppor = nul ? "non disponible" : C.formaterNutriment(C.apport(a, q0, n.cle), n.affichage === "L" && a.unite !== "L" ? { unite: "g" } : n);
        return `<div class="fiche-ligne${nul ? " nul" : ""}" data-cle="${n.cle}">
          <div class="fiche-nom">${esc(n.nom)}</div>
          <div class="fiche-vals"><span class="fiche-100">${p100}<small> / 100 g${manges}</small></span><span>${ppor}<small> / ${esc(C.libelleQuantite(a, q0))}${peses}</small></span></div>
          <div class="fiche-prov">${val ? provenance(val) : "non disponible"}${val?.trace ? " · traces ou valeur sous le seuil" : ""}</div>
        </div>`;
      })
      .join("")}`;
  }).join("");
  ouvrirFeuille(enClair(`
    <div class="feuille-tete"><h2><span aria-hidden="true">${a.icone}</span> ${esc(a.nom)}</h2>${a.a_confirmer ? '<span class="badge">à confirmer</span>' : ""}</div>
    <dl class="fiche-meta">
      <dt>Portion</dt><dd>${esc(portion)}${a.poids_unite_g && a.unite !== "L" ? ` · 1 ${esc(a.unite)} = ${C.formater(a.poids_unite_g, "g")} g` : ""}</dd>
      ${a.poids_source ? `<dt>Poids de la portion</dt><dd>${esc(a.poids_source)}</dd>` : ""}
      <dt>Part comestible</dt><dd>${Math.round(a.part_comestible * 100)} %${a.part_comestible_source ? ` · ${esc(a.part_comestible_source)}` : ""}</dd>
      <dt>État</dt><dd>${esc(a.etat)}</dd>
      ${entreeCiqual(a)}
      ${a.tailles ? `<dt>Tailles</dt><dd>${a.tailles.map((t) => `${esc(t.nom)} : ${C.formaterNombre(t.poids_g)} g (${esc(t.source)})`).join(" ; ")}</dd>` : ""}
      ${a.cuisson ? `<dt>Cuisson</dt><dd class="fiche-cuisson">${Math.round(a.cuisson.retention_lipides * 100)} % du gras gardé (${esc(a.cuisson.methode)}) : lipides et acides gras × ${C.formaterNombre(a.cuisson.retention_lipides)}, énergie diminuée de 9 kcal par gramme de lipides perdu. Les valeurs « / 100 g » ci-dessous sont celles de la table ; les apports en tiennent compte. <span class="citation">${esc(a.cuisson.source)}</span></dd>` : ""}
      ${acidesGras(a)}
      ${a.notes ? `<dt>Notes</dt><dd>${esc(a.notes)}</dd>` : ""}
    </dl>
    ${a.unite === "L" ? "" : `<p class="aide fiche-grammes">Tu peux aussi ajouter en grammes${a.part_comestible !== 1 ? ` (poids pesé tel que décrit ici, part comestible de ${Math.round(a.part_comestible * 100)} % appliquée)` : ""}.</p>`}
    ${lignes}`));
}

// ---------- Journal ----------

function rendreJournal() {
  const lignes = [...etat.journal]
    .map((e, i) => ({ e, i }))
    .reverse()
    .map(({ e }) => {
      const al = parId[e.alimentId];
      if (!al) return "";
      const v = (c) => C.apport(al, e.quantite, c, e.unite, e.taille);
      const h = new Date(e.heure).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
      return `<li class="j-ligne" data-id="${e.id}">
        <div class="j-tete"><span class="j-heure">${h}</span><span class="j-nom"><span aria-hidden="true">${al.icone}</span> ${esc(al.nom)}${al.a_confirmer ? ' <span class="badge">à confirmer</span>' : ""}</span></div>
        <div class="j-detail"><span class="j-q">${esc(C.libelleQuantite(al, e.quantite, e.unite, e.taille))}</span>
          <span><b>${C.formater(v("energie"), "kcal")}</b> kcal</span>
          <span class="c-prot">P ${C.formater(v("proteines"), "g")}</span>
          <span class="c-gluc">G ${C.formater(v("glucides"), "g")}</span>
          <span class="c-lip">L ${C.formater(v("lipides"), "g")}</span></div>
        <button class="j-suppr" data-act="supprimer" data-id="${e.id}" aria-label="Supprimer ${esc(al.nom)}">${CROIX}</button>
      </li>`;
    })
    .join("");
  $("#vue-journal").innerHTML = `
    <h2 class="titre">Journal <span class="titre-date">du ${dateLongue(etat.jour)}</span></h2>
    ${etat.journal.length ? `<ul class="journal">${lignes}</ul>` : '<p class="vide">Rien d\'ajouté aujourd\'hui.</p>'}
    <button class="btn btn-large btn-danger btn-tenir" data-act="raz">Remise à zéro</button>
    <p class="aide">Touche pour confirmer, ou tiens le bouton pour effacer tout de suite. Remise à zéro automatique à minuit. Chaque journée est archivée sur l'appareil avant d'être vidée.</p>`;
}

function supprimer(id) {
  const i = etat.journal.findIndex((e) => e.id === id);
  if (i < 0) return;
  const ligne = $(`.j-ligne[data-id="${id}"]`);
  const hauteur = ligne.offsetHeight;
  const rang = [...ligne.parentNode.children].indexOf(ligne);
  const [e] = etat.journal.splice(i, 1);
  sauver();
  rafraichir();
  // Les lignes du dessous remontent prendre la place.
  if (!calme()) for (const l of [...document.querySelectorAll(".j-ligne")].slice(rang)) l.animate([{ transform: `translateY(${hauteur}px)` }, { transform: "none" }], { duration: 320, easing: SORTIE });
  toast(`Supprimé : ${libelleEntree(parId[e.alimentId], e.quantite, e.unite, e.taille)}`, () => {
    etat.journal.splice(Math.min(i, etat.journal.length), 0, e);
    sauver();
    rafraichir();
  });
}

function demanderRaz() {
  ouvrirFeuille(`
    <h2>Remettre la journée à zéro ?</h2>
    <p>Le journal et l'activité du jour (calories de l'app Santé, exercices de salle, créatine) seront vidés. Une copie est gardée dans l'historique de l'appareil. Les pesées ne bougent pas.</p>
    <div class="rangee"><button class="btn btn-large" data-act="fermer">Garder</button>
    <button class="btn btn-large btn-danger" data-act="raz-ok">Remettre à zéro</button></div>`, false);
}

function razManuelle() {
  fermerFeuille();
  const avant = { etat: structuredClone(etat), historique: [...historique] };
  const r = C.remiseAZero(etat, historique, "manuel", new Date());
  etat = r.etat;
  historique = r.historique;
  ui.saisie = {};
  sauver();
  rafraichir();
  toast("Journée remise à zéro", () => {
    etat = avant.etat;
    historique = avant.historique;
    sauver();
    verifierJour(false); // si minuit est passé entre-temps, la journée restaurée part dans l'historique
    rafraichir();
  }, 8000);
}

// ---------- Bilan ----------

// Sélecteur « Jour | Semaine » en haut du Bilan.
function selecteurBilan() {
  const b = (vue, nom) => `<button data-act="bilan-vue" data-vue="${vue}" aria-pressed="${ui.bilanVue === vue}">${nom}</button>`;
  return `<div class="segment" role="group" aria-label="Période du bilan">${b("jour", "Jour")}${b("semaine", "Semaine")}</div>`;
}

function rendreBilan(ctx) {
  if (ui.bilanVue === "semaine") return rendreSemaine();
  rendreBilanJour(ctx);
  $("#vue-bilan").insertAdjacentHTML("afterbegin", selecteurBilan());
}

// ---------- Bilan de la semaine ----------

function bilanCourant() {
  const lundi = ui.lundi ?? C.lundiDe(etat.jour);
  return C.bilanSemaine({ lundi, aujourdhui: etat.jour, etat, historique, foods, activite });
}

// Repères de la semaine, sur la moyenne des jours terminés : le résumé (en haut) et le détail par nutriment (en bas).
function reperesSemaine(b) {
  const t = C.moyennesSemaine(b, foods);
  if (!t) return ['<section class="carte" id="reperes"><h2>Tes repères santé</h2><p class="aide">Ils apparaissent dès qu\'un jour de la semaine est terminé et rempli.</p></section>', ""];
  const n = b.totaux.jours;
  const contexteRef = { poids: C.poidsDuJour(etat.pesees, b.dimanche), depense: b.totaux.depense / n, energie: t.energie.total };
  const r = C.resumeReperes(t, refs, foods, contexteRef);
  const liste = (titre, classe, l) =>
    l.length
      ? `<h3>${titre}</h3><div class="reperes ${classe}">${l.map((x) => `<button data-act="explication" data-cle="${x.cle}"><span>${esc(x.nom.replace(/ \(.*\)$/, ""))}</span><b>${Math.round(x.pct)}\u00a0%</b></button>`).join("")}</div>`
      : "";
  const total = Object.values(r).flat().length;
  return [
    `<section class="carte" id="reperes" data-bons="${r.bons.length}" data-total="${total}"><h2>Tes repères santé</h2>
      <p class="gros">${r.bons.length} repères atteints sur ${total}</p>
      <p class="aide">Moyenne par jour, sur ${n} jour${n > 1 ? "s" : ""}.</p>
      ${liste("À remonter", "a-remonter", r.remonter)}${liste("À baisser", "a-baisser", r.baisser)}${liste("Données incomplètes", "a-completer", r.incomplets)}
      <p class="aide">${esc("Un repère se tient en moyenne, pas chaque jour. L'appli juge ton assiette, pas ta santé : seuls une prise de sang et un médecin confirment un manque.")}</p></section>`,
    `<h2 class="moyennes">Moyenne par jour</h2>${LEGENDE}${cartesNutriments(t, contexteRef, true)}`,
  ];
}

function rendreSemaine() {
  const b = bilanCourant();
  const [resume, detail] = reperesSemaine(b);
  const t = b.totaux;
  const kcal = (v) => C.formater(v, "kcal");
  const signe = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + kcal(Math.abs(v));
  const courte = (j) => enDate(j).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
  const lignes = b.jours
    .map((j) => {
      const tete = `<span class="sj-jour">${j.nomJour[0].toUpperCase() + j.nomJour.slice(1)} ${enDate(j.date).getDate()}</span>`;
      if (j.etat !== "rempli" && j.etat !== "en cours") {
        const detail = j.etat === "dépense inconnue" ? `${kcal(j.totaux.energie)} kcal mangées · dépense inconnue (pas de pesée)` : j.etat;
        return `<li class="sj sj-vide" data-date="${j.date}" data-etat="${j.etat}"><div class="sj-tete">${tete}<span class="sj-etat">${esc(j.etat)}</span></div>
          ${j.etat === "dépense inconnue" ? `<div class="sj-detail">${detail}</div>` : ""}</li>`;
      }
      return `<li class="sj${j.etat === "en cours" ? " sj-en-cours" : ""}" data-date="${j.date}" data-etat="${j.etat}" data-solde="${j.solde}">
        <div class="sj-tete">${tete}${j.etat === "en cours" ? '<span class="sj-etat">en cours</span>' : ""}<span class="sj-solde ${j.solde < 0 ? "deficit" : "surplus"}">${signe(j.solde)}</span></div>
        <div class="sj-detail"><span>${kcal(j.totaux.energie)} mangées</span><span>${kcal(j.depense)} dépensées</span><span class="c-prot">P ${C.formater(j.totaux.proteines, "g")} g</span></div>
      </li>`;
    })
    .join("");
  const p = b.poids;
  const poids = C.texteEvolutionPoids(p);
  const courante = b.lundi === C.lundiDe(etat.jour);
  $("#vue-bilan").innerHTML = `${selecteurBilan()}
    <div class="semaine-nav">
      <button class="btn-icone" data-act="semaine" data-d="-7" aria-label="Semaine précédente"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <h2 class="semaine-titre">Du ${b.lundi.slice(5, 7) === b.dimanche.slice(5, 7) ? enDate(b.lundi).getDate() : courte(b.lundi)} au ${courte(b.dimanche)}</h2>
      <button class="btn-icone" data-act="semaine" data-d="7" aria-label="Semaine suivante"${courante ? " disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
    </div>
    ${C.estDimanche(etat.jour) && courante ? '<p class="dimanche">C\'est dimanche : exporte ton bilan de la semaine.</p>' : ""}
    <section class="verdict${t.jours ? (t.solde < 0 ? " deficit" : " surplus") : ""}" data-solde="${t.jours ? t.solde : ""}" data-jours="${t.jours}">
      <p class="verdict-texte">${esc(C.verdictSemaine(b))}</p>
      ${t.jours ? `<p>Soit ${signe(t.soldeMoyen)} kcal par jour en moyenne · ${kcal(t.mange)} mangées pour ${kcal(t.depense)} dépensées · protéines ${C.formater(t.proteinesMoyennes, "g")} g par jour.</p>` : ""}
      ${b.totauxAvecAujourdhui ? `<p class="verdict-avec" data-solde="${b.totauxAvecAujourdhui.solde}" data-jours="${b.totauxAvecAujourdhui.jours}">${esc(C.verdictAvecAujourdhui(b))}</p>` : ""}
      <p class="evolution-poids">${esc(poids)}</p>
    </section>
    ${resume}
    <ul class="semaine">${lignes}</ul>
    <p class="aide">La dépense est une estimation (masse grasse : réglage actuel). Le verdict porte sur les jours terminés ; la journée en cours est ajoutée à part. Les jours non remplis, à venir ou sans pesée ne comptent pas.</p>
    <button class="btn btn-large btn-principal" data-act="exporter">Exporter la semaine (Excel)</button>
    ${detail}`;
}

// Export CSV : menu de partage de l'iPhone si possible (Fichiers, Excel, Numbers), sinon téléchargement.
async function exporterSemaine() {
  const b = bilanCourant();
  const maintenant = new Date();
  const csv = C.csvSemaine(b, {
    genereLe: `${C.jourLocal(maintenant)} ${maintenant.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`,
    profil: refs.profil.split(". ")[0] + ".",
    masseGrasse: etat.reglages.masseGrasse,
  });
  const nom = `bilan-semaine-${b.lundi}.csv`;
  const fichier = new File([csv], nom, { type: "text/csv;charset=utf-8" });
  if (navigator.canShare?.({ files: [fichier] })) {
    try {
      await navigator.share({ files: [fichier], title: `Bilan de la semaine du ${b.lundi}` });
      return;
    } catch (e) {
      if (e.name === "AbortError") return; // partage annulé : pas une erreur
    }
  }
  const lien = document.createElement("a");
  lien.href = URL.createObjectURL(fichier);
  lien.download = nom;
  document.body.append(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(lien.href), 10000);
}

const LEGENDE = '<p class="legende"><span class="l-min">À atteindre</span> <span class="l-max">À ne pas dépasser</span> <span class="l-four">Fourchette</span></p>';

// Une carte par groupe de nutriments, pour un jour ou pour la moyenne de la semaine.
function cartesNutriments(t, contexteRef, semaine) {
  return GROUPES_BILAN.map(({ groupe, titre }) => {
    const lignes = foods.nutriments.filter((n) => n.groupe === groupe && (semaine || !n.semaine)).map((n) => ligneBilan(n, t[n.cle], C.referenceConcrete(refs.nutriments[n.cle], contexteRef)));
    return `<section class="carte"><h2>${titre}</h2>${lignes.join("")}</section>`;
  }).join("");
}

function rendreBilanJour({ t, dep, poids }) {
  const tables = [foods.table_ciqual, foods.table_bls].map((x) => ({ titre: x.nom, url: `https://doi.org/${x.doi}` }));
  const sources = [...Object.values(refs.sources), ...tables]
    .map((s) => `<li>${esc(s.titre)}${s.url ? ` <span class="url">${esc(s.url)}</span>` : ""}${s.consulte ? ` (consulté le ${esc(s.consulte)})` : ""}</li>`)
    .join("");
  $("#vue-bilan").innerHTML = `
    <h2 class="titre">Bilan <span class="titre-date">du ${dateLongue(etat.jour)}</span></h2>
    ${blocEnergie(t, dep, poids)}
    <p class="aide">${esc("Un seul jour dit peu de choses : pour juger, regarde la moyenne dans « Semaine ».")}</p>
    ${LEGENDE}
    ${cartesNutriments(t, { poids, depense: dep ? dep.total : null, energie: t.energie.total })}
    <section class="carte sources"><h2>Références</h2>
      <details data-garde="references"><summary>D'où viennent les repères</summary>
      <p class="aide">${esc(refs.profil)} Références du ${esc(enClair(refs.date))}.</p>
      <p class="aide">${esc(refs.explication)}</p>
      <ul class="citation">${enClair(sources)}</ul></details></section>`;
}

function ligneBilan(n, tot, r) {
  const et = C.etatReference(tot.total, r);
  let refTexte = "";
  let barre = "";
  const pourquoi = (r) => (r.raison === "energie" ? "rien mangé pour l'instant" : "saisis ton poids");
  if (n.cle === "energie") {
    // Énergie : la dépense estimée sert de repère, sans état ; on affiche le solde mangé − dépensé.
    if (r?.inconnue) refTexte = `Dépense estimée : — <small>(${pourquoi(r)})</small>`;
    else if (r) {
      const solde = tot.total - r.bas;
      refTexte = `Dépense estimée : ${C.formater(r.bas, "kcal")} kcal · solde <span class="solde ${solde < 0 ? "deficit" : "surplus"}" data-solde="${solde}">${solde > 0 ? "+" : solde < 0 ? "−" : ""}${C.formater(Math.abs(solde), "kcal")} kcal</span>`;
      barre = `<div class="barre t-egal" role="img" aria-label="${Math.round(et.pct)} % de la dépense"><span style="width:${Math.min(100, et.pct)}%"></span></div>`;
    }
  } else if (r?.inconnue) refTexte = `${LIBELLE_TYPE[r.type]} : — <small>(${pourquoi(r)})</small>`;
  else if (r) {
    const borne = r.type === "fourchette" ? `${C.formaterNutriment(r.bas, n).replace(/ \S+$/, "")} à ${C.formaterNutriment(r.haut, n)}` : C.formaterNutriment(r.bas, n);
    refTexte = `${LIBELLE_TYPE[r.type]} : ${borne} · <b>${Math.round(et.pct)}\u00a0%</b>${r.type === "fourchette" ? " du minimum" : ""}`;
    // Fourchette : la barre va de 0 à la borne haute ; le repère marque la borne basse (100 % du minimum),
    // le bout de la barre la borne haute.
    const largeur = r.type === "fourchette" ? (r.haut > 0 ? (tot.total / r.haut) * 100 : 0) : et.pct;
    const marque = r.type === "fourchette" && r.haut > 0 ? `<i class="repere" style="left:${(r.bas / r.haut) * 100}%"></i><i class="repere repere-haut"></i>` : "";
    barre = `<div class="barre t-${r.type} e-${et.etat}" role="img" aria-label="${Math.round(et.pct)} %"><span style="width:${Math.min(100, largeur)}%"></span>${marque}</div>`;
  }
  const ouvert = ui.manquantsOuverts.has(n.cle);
  return `<div class="ligne-nut t-${r?.type || "aucun"}" data-cle="${n.cle}" data-total="${tot.total}" data-incomplet="${tot.incomplet ? 1 : 0}"${et && n.cle !== "energie" ? ` data-etat="${et.etat}" data-pct="${et.pct}"` : ""}>
    ${zoneExplication(n.cle, n.nom, `<div class="nut-tete"><span class="nut-nom">${esc(n.nom)}</span>
      <span class="nut-val">${C.formaterNutriment(tot.total, n)}</span></div>
    ${barre}
    ${refTexte ? `<div class="nut-ref">${refTexte}</div>` : ""}`)}
    ${tot.incomplet ? `<button class="marque-incomplet" data-act="manquants" data-cle="${n.cle}" aria-expanded="${ouvert}">incomplet</button>
      <p class="manquants" ${ouvert ? "" : "hidden"}>Pas de donnée pour : ${tot.manquants.map(esc).join(", ")}</p>` : ""}
  </div>`;
}

// Partie d'une ligne du Bilan qui ouvre l'explication du nutriment. Le marqueur « incomplet », à côté,
// garde son propre geste (liste des aliments sans donnée).
function zoneExplication(cle, nom, html) {
  return `<div class="nut-zone" role="button" tabindex="0" data-act="explication" data-cle="${cle}" aria-label="Explication : ${esc(nom)}">${html}</div>`;
}

const SECTIONS_EXPLICATION = [
  ["role", "À quoi ça sert"],
  ["sante", "Est-ce bon d'en manger ?"],
  ["fourchette", "Ce qui est conseillé"],
  ["trop_peu", "Si tu en manges trop peu"],
  ["trop", "Si tu en manges trop"],
];

// Feuille d'explication : la ligne du Bilan affiché (copie exacte), les 5 sections, les sources.
function ouvrirExplication(cle) {
  const ex = explications.nutriments[cle];
  const ligne = $(`#vue-bilan .ligne-nut[data-cle="${cle}"]`);
  if (!ex || !ligne) return;
  const copie = ligne.cloneNode(true);
  const zone = copie.querySelector(".nut-zone");
  for (const a of ["role", "tabindex", "data-act", "aria-label"]) zone.removeAttribute(a);
  const nom = ligne.querySelector(".nut-nom").textContent;
  const sources = ex.sources
    .map((k) => explications.sources[k])
    .filter(Boolean)
    .map((s) => `<li>${esc(s.titre)}${s.url ? ` <span class="url">${esc(s.url)}</span>` : ""}</li>`)
    .join("");
  ouvrirFeuille(`
    <div class="feuille-tete"><h2>${esc(nom)}</h2></div>
    <div class="explication-jour"><h3>${ui.bilanVue === "semaine" ? "Moyenne par jour cette semaine" : "Aujourd'hui"}</h3>${copie.outerHTML}</div>
    ${SECTIONS_EXPLICATION.map(([k, titre]) => `<section class="explication" data-section="${k}"><h3>${titre}</h3><p>${esc(ex[k])}</p></section>`).join("")}
    <h3>Sources</h3><ul class="citation explication-sources">${sources}</ul>
    <p class="avertissement">${esc(explications.avertissement)}</p>`);
}

// Nom de la ligne « activité » de la dépense ; une journée notée en km, avant le champ Santé, garde « Marche ».
const nomActive = (a) => (!a.sante && a.km ? `Marche (${C.formater(a.km, "g")} km)` : "App Santé");

// Journée sédentaire affichée : elle prend l'écart d'arrondi (1 kcal), pour que l'addition des lignes tombe juste à l'écran.
const sedentaireAffiche = (dep) => C.formater(Math.round(dep.total) - Math.round(dep.active) - Math.round(dep.salle), "kcal");

function blocEnergie(t, dep, poids) {
  const s = activite.sources;
  const detail = dep
    ? `<dl class="detail-dep">
        <dt>Journée sédentaire</dt><dd>${sedentaireAffiche(dep)} kcal</dd>
        <dt>${nomActive(etat.activite)}</dt><dd>${C.formater(dep.active, "kcal")} kcal</dd>
        <dt>Salle${dep.minutesSalle ? ` (${C.formater(dep.minutesSalle, "kcal")} min)` : ""}</dt><dd>${C.formater(dep.salle, "kcal")} kcal</dd>
        <dt>Dépense estimée</dt><dd><b>${C.formater(dep.total, "kcal")} kcal</b></dd></dl>`
    : `<p class="alerte">Dépense inconnue : <button class="lien" data-act="onglet" data-onglet="poids">saisis ton poids</button> pour l'estimer.</p>`;
  return `<section class="carte energie" data-cle="energie-bloc">
    <h2>Énergie</h2>
    <p class="gros">${C.formater(t.energie.total, "kcal")} kcal mangées${dep ? ` sur ${C.formater(dep.total, "kcal")} dépensées` : ""}</p>
    ${detail}
    <details data-garde="sources-dep"><summary>Comment c'est calculé</summary>
    <p class="aide">Poids utilisé : ${poids ? `${C.formater(poids, "g")} kg` : "—"}, masse grasse ${C.formater(etat.reglages.masseGrasse, "g")} %. ${esc(activite.explication)}</p>
    <p class="aide">${esc(`Sources : Cunningham 1991 (repos) ; FAO/OMS/UNU 2004 (journée sédentaire, facteur ${C.formaterNombre(activite.facteur_journee_sedentaire.valeur)}) ; app Santé (énergie active) ; études en laboratoire (salle, ${C.formaterNombre(activite.salle.kcal_par_kg_et_par_serie)} kcal par kg et par série).`)}</p>
    <ul class="citation">${Object.values(s).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
      <p class="aide">${esc(activite.salle.note)}</p></details>
  </section>`;
}

// ---------- Activité ----------

function rendreActivite({ dep, poids }) {
  const a = etat.activite;
  const veille = hier();
  const creatine = C.joursCreatine(etat, historique);
  // Salle : tous les exercices, groupés par muscle ; un exercice coché montre le choix de 1 à 4 séries.
  const salle = C.salleDuJour(activite, a);
  const faites = Object.fromEntries(salle.exercices.map((e) => [e.id, e.series]));
  const groupes = activite.groupes_exercices
    .map((g) => {
      const boutons = activite.exercices
        .filter((e) => e.groupe === g.id)
        .map((e) => {
          const ok = e.id in faites;
          const n = faites[e.id] ?? e.series;
          const choix = [1, 2, 3, 4].map((x) => `<button data-act="series" data-id="${e.id}" data-n="${x}" aria-pressed="${x === n}">${x}</button>`).join("");
          return `<div class="exercice${ok ? " coche" : ""}" data-id="${e.id}"><button class="exercice-tete" data-act="exercice" data-id="${e.id}" aria-pressed="${ok}">
            <span class="case-boite" aria-hidden="true">${COCHE}</span><span class="exercice-nom">${esc(e.nom)}</span><span class="exercice-series">${C.nbSeries(n)}</span></button>
            <div class="exercice-choix"${ok ? "" : " hidden"}><div class="segment segment-s" style="--i: ${n - 1}" role="group" aria-label="Nombre de séries : ${esc(e.nom)}">${choix}</div></div></div>`;
        })
        .join("");
      return `<div class="groupe-exercices"><h3><span aria-hidden="true">${g.icone}</span> ${esc(g.nom)}</h3>${boutons}</div>`;
    })
    .join("");
  const kcalSalle = C.kcalSalle(activite, salle.series, poids);
  const nbEx = salle.exercices.length;
  const totalSalle = `<p class="salle-total" id="salle-total" data-series="${salle.series}" data-kcal="${kcalSalle ?? ""}">${
    salle.series
      ? `<b>${nbEx} exercice${nbEx > 1 ? "s" : ""}${salle.ancienne ? ` + ${esc(salle.ancienne.nom)} (ancien module)` : ""}</b> · ${C.nbSeries(salle.series)} · ~${C.formater(salle.minutes, "kcal")} min · ${kcalSalle === null ? "— kcal" : `+${C.formater(kcalSalle, "kcal")} kcal`}`
      : "Touche les exercices faits aujourd'hui, puis le nombre de séries."
  }</p>`;
  $("#vue-activite").innerHTML = `
    <h2 class="titre">Activité</h2>
    <section class="carte"><h2>Calories actives</h2>
      <div class="champs2">
        ${champ("a-sante", "sante", "Aujourd'hui", a.sante, "decimal", "kcal")}
        ${veille ? champ("a-hier", "hier", "Hier", veille.activite.sante ?? 0, "decimal", "kcal") : ""}
      </div>
      <p class="message" id="avis-sante" role="status"${santeElevee(dep) ? "" : " hidden"}>${esc("Chiffre élevé : vérifie que c'est bien « Énergie active », sans l'énergie au repos, que l'appli compte déjà.")}</p>
      <p class="aide">${esc("Recopie « Énergie active » de l'app Santé (l'anneau Bouger de l'app Forme). Les pas, la distance et les étages montés sont déjà dedans. La salle se coche plus bas.")}</p>
      <p class="aide">${esc("Le chiffre est complet le soir. Tu peux le corriger le lendemain, dans « Hier ».")}</p>
    </section>
    <section class="carte"><h2>Salle</h2>
      ${totalSalle}
      ${nbEx ? '<button class="lien tout-decocher" data-act="tout-decocher">Tout décocher</button>' : ""}
      ${groupes}
      <details data-garde="calcul-salle"><summary>Comment c'est calculé</summary><p class="aide">${esc(`${C.formaterNombre(activite.salle.kcal_par_kg_et_par_serie)} kcal par kg et par série menée à l'échec${poids ? `, soit environ ${C.formater(C.kcalSalle(activite, 1, poids), "kcal")} kcal par série à ${C.formater(poids, "g")} kg` : ""}. C'est le milieu des mesures faites en laboratoire. L'effort, la récupération entre les séries et la dépense qui continue après la séance sont dedans. Durée affichée = séries × ${C.formaterNombre(activite.salle.minutes_effort_par_serie + activite.salle.minutes_repos_par_serie)} min : c'est une hypothèse, sans effet sur les calories.`)}</p></details>
    </section>
    <section class="carte carte-case">
      <button class="case${a.creatine ? " cochee" : ""}" data-act="creatine" aria-pressed="${a.creatine}">Créatine prise<span class="bascule" aria-hidden="true"><i></i></span></button>
      <p class="aide" id="creatine-jours" data-jours="${creatine}">Notée ${creatine} jour${creatine > 1 ? "s" : ""} sur les 28 derniers.</p>
      <details data-garde="creatine"><summary>Ce que ça change</summary>
        ${activite.creatine.explication.map((p) => `<p class="aide">${esc(p)}</p>`).join("")}
        <ul class="citation">${activite.creatine.sources.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></details>
    </section>
    <section class="carte" id="a-depense-carte">${htmlDepense(dep)}</section>`;
}

// Carte « Dépense du jour » (mise à jour seule après une saisie, sans toucher aux champs ni aux boutons).
function htmlDepense(dep) {
  return `<h2>Dépense du jour</h2>
      ${dep ? `<dl class="detail-dep" id="a-depense" data-total="${dep.total}">
        <dt>Journée sédentaire (repos ${C.formater(dep.repos, "kcal")} ×\u00a0${C.formaterNombre(activite.facteur_journee_sedentaire.valeur)})</dt><dd>${sedentaireAffiche(dep)} kcal</dd>
        <dt>${nomActive(etat.activite)}</dt><dd>${C.formater(dep.active, "kcal")} kcal</dd>
        <dt>Salle</dt><dd>${C.formater(dep.salle, "kcal")} kcal</dd>
        <dt>Total</dt><dd><b>${C.formater(dep.total, "kcal")} kcal</b></dd></dl>`
        : `<p class="alerte" id="a-depense" data-total="">Dépense inconnue : <button class="lien" data-act="onglet" data-onglet="poids">saisis ton poids</button>.</p>`}`;
}

// ---------- Poids ----------

const signe = (x) => (x > 0 ? "+" : x < 0 ? "−" : "±") + C.formater(Math.abs(x), "g");

function rendrePoids() {
  const tab = C.tableauPesees(etat.pesees);
  const lignes = [...tab]
    .reverse()
    .map((p) => `<tr data-date="${p.date}"><td>${dateCourte(p.date)}</td><td><b>${C.formater(p.kg, "g")}</b></td><td>${p.variation === null ? "—" : signe(p.variation)}</td>
      <td><button class="j-suppr" data-act="suppr-pesee" data-date="${p.date}" aria-label="Supprimer la pesée du ${dateCourte(p.date)}">${CROIX}</button></td></tr>`)
    .join("");
  $("#vue-poids").innerHTML = `<h2 class="titre">Poids</h2>${RAPPEL.replace("RAPPEL_ID", "rappel-poids")}
    <section class="carte"><h2>Pesée du jour</h2>
      ${champ("p-brouillon", "poids", '<span class="visuellement-cache">Poids</span>', ui.poids, "decimal", "kg")}
      <button class="btn btn-large btn-principal" data-act="enregistrer-poids">Enregistrer pour aujourd'hui</button>
    </section>
    <section class="carte"><h2>Courbe</h2>${courbe(tab)}
      <p class="aide">La créatine peut faire prendre un peu de poids en eau, surtout au début : regarde la tendance sur plusieurs semaines.</p></section>
    <section class="carte" id="vraie-depense">${htmlVraieDepense()}</section>
    <section class="carte"><h2>Toutes les pesées</h2>
      ${tab.length ? `<div class="table-defil"><table class="pesees"><thead><tr><th>Date</th><th>kg</th><th>Variation</th><th><span class="visuellement-cache">Supprimer</span></th></tr></thead><tbody>${lignes}</tbody></table></div>` : '<p class="vide">Aucune pesée pour l\'instant.</p>'}
    </section>
    <section class="carte"><h2>Masse grasse</h2>
      <div class="reglage"><span class="reglage-nom">Pour le calcul de la dépense</span><span class="reglage-val" id="p-mg" data-valeur="${etat.reglages.masseGrasse}">${C.formater(etat.reglages.masseGrasse, "g")} %</span></div>
      <div class="rangee2"><button class="btn" data-act="mg" data-d="-0.5">−0,5 %</button><button class="btn" data-act="mg" data-d="0.5">+0,5 %</button></div>
    </section>`;
}

// Carte « Ta vraie dépense » : déduite des repas et de la balance, puis comparée à l'estimation de l'appli.
function htmlVraieDepense() {
  const r = C.vraieDepense({ etat, historique, foods, activite });
  const v = activite.vraie_depense;
  const dix = (x) => Math.round(x / 10) * 10; // la marge dépasse 100 kcal : les unités n'auraient pas de sens
  const kcal = (x) => `${C.formater(Math.abs(x), "kcal")} kcal`;
  let corps;
  if (r.manque === "repas") {
    corps = `<p class="vide">${esc(`Il manque des repas notés : ${r.notes} jours sur ${r.jours} avant ta dernière pesée. Il en faut au moins ${Math.ceil(v.part_jours_notes * r.jours)}.`)}</p>`;
  } else if (r.manque) {
    const suite = !r.date ? "Enregistre ton poids pour commencer." : r.date > etat.jour ? `Résultat possible à ta pesée du ${dateCourte(r.date)}.` : "Pèse-toi un matin pour avoir le résultat.";
    corps = `<p class="vide">${esc(`Il faut 4 semaines entre deux pesées, avec tes repas notés. ${suite}`)}</p>`;
  } else {
    const total = dix(r.depense), mange = dix(r.mange), reserves = total - mange, estimee = dix(r.estimee);
    const ecart = r.depense - r.estimee;
    const verdict = Math.abs(ecart) <= r.marge
      ? "L'écart est plus petit que la marge : son estimation tient la route."
      : ecart > 0
        ? `Tu dépenses plus : environ ${kcal(total - estimee)} de plus par jour. Vérifie d'abord que les calories de l'app Santé sont bien recopiées.`
        : `Tu dépenses moins : environ ${kcal(total - estimee)} de moins par jour. Ou alors, des repas n'ont pas été notés.`;
    corps = `<p class="gros">${esc(`${kcal(total)} par jour, à ${C.formater(dix(r.marge), "kcal")} près`)}</p>
      <dl class="detail-dep">
        <dt>Mangé par jour</dt><dd>${kcal(mange)}</dd>
        <dt>${reserves < 0 ? "Mis en réserve" : "Pris dans tes réserves"}</dt><dd>${reserves < 0 ? "−" : "+"}${kcal(reserves)}</dd>
        <dt>Vraie dépense</dt><dd><b>${kcal(total)}</b></dd></dl>
      <p class="message">${esc(`L'appli estime ${kcal(estimee)} en moyenne sur les mêmes jours. ${verdict}`)}</p>
      <p class="aide">${esc(`Du ${dateCourte(r.du)} au ${dateCourte(r.au)}, ${r.notes} jours notés sur ${r.jours}. Tendance du poids : ${signe(C.arrondi1(r.kgParSemaine))} kg par semaine.`)}</p>`;
  }
  return `<h2>Ta vraie dépense</h2>${corps}
    <details data-garde="vraie-dep"><summary>Comment c'est calculé</summary>
      ${v.explication.map((x) => `<p class="aide">${esc(x)}</p>`).join("")}
      <ul class="citation">${v.sources.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></details>`;
}

// Courbe SVG faite main : les pesées (une par semaine), points reliés.
function courbe(tab) {
  if (tab.length < 2) return '<p class="vide">La courbe apparaît à partir de deux pesées.</p>';
  const L = 340, H = 210, m = { g: 46, d: 12, h: 42, b: 28 }; // place pour la bulle au-dessus du premier point
  const jours = (d) => Date.UTC(...d.split("-").map((x, i) => Number(x) - (i === 1 ? 1 : 0))) / 864e5;
  const x0 = jours(tab[0].date), x1 = jours(tab[tab.length - 1].date);
  const vals = tab.map((p) => p.kg);
  let y0 = Math.min(...vals), y1 = Math.max(...vals);
  if (y1 - y0 < 1) { y0 -= 0.5; y1 += 0.5; }
  const X = (d) => m.g + ((jours(d) - x0) / Math.max(1, x1 - x0)) * (L - m.g - m.d);
  const Y = (v) => m.h + (1 - (v - y0) / (y1 - y0)) * (H - m.h - m.b);
  const chemin = (k) => tab.map((p, i) => `${i ? "L" : "M"}${X(p.date).toFixed(1)},${Y(p[k]).toFixed(1)}`).join(" ");
  const graduations = [y0, (y0 + y1) / 2, y1].map((v) => `<line x1="${m.g}" x2="${L - m.d}" y1="${Y(v)}" y2="${Y(v)}" class="grille"/><text x="${m.g - 10}" y="${Y(v) + 4}" text-anchor="end">${C.formater(v, "g")}</text>`).join("");
  return `<div class="courbe-boite"><svg class="courbe" viewBox="0 0 ${L} ${H}" role="img" aria-label="Courbe des pesées">
    ${graduations}
    <text x="${m.g}" y="${H - 6}">${dateCourte(tab[0].date)}</text><text x="${L - m.d}" y="${H - 6}" text-anchor="end">${dateCourte(tab[tab.length - 1].date)}</text>
    <path d="${chemin("kg")} L${L - m.d},${H - m.b} L${m.g},${H - m.b} Z" class="c-aire"/>
    <path d="${chemin("kg")}" class="c-poids" pathLength="1"/>
    ${tab.map((p) => `<circle cx="${X(p.date).toFixed(1)}" cy="${Y(p.kg).toFixed(1)}" r="4" class="c-point" data-lecture="${dateCourte(p.date)} · ${C.formater(p.kg, "g")} kg"/>`).join("")}
  </svg><div class="bulle" aria-hidden="true" hidden></div></div>
`;
}

// ---------- Feuille du bas, toast ----------

function ouvrirFeuille(html, croix = true) {
  const f = $("#feuille");
  f.mouvement?.cancel();
  f.innerHTML = `<div class="feuille-barre"><div class="feuille-poignee" aria-hidden="true"></div>${croix ? `<button class="croix" data-act="fermer" aria-label="Fermer">${CROIX}</button>` : ""}</div>${html}`;
  f.hidden = false;
  $("#voile").hidden = false;
  $("#voile").classList.remove("part");
  document.body.classList.add("feuille-ouverte");
  f.scrollTop = 0;
  if (!calme()) f.mouvement = f.animate([{ transform: "translateY(100%)" }, { transform: "none" }], { duration: 420, easing: SORTIE });
}
// depuis : décalage en px quand la feuille est lâchée après avoir été tirée vers le bas.
function fermerFeuille(depuis = 0) {
  const f = $("#feuille");
  document.body.classList.remove("feuille-ouverte");
  $("#voile").classList.add("part");
  const fin = () => {
    f.hidden = true;
    $("#voile").hidden = true;
  };
  f.mouvement?.cancel();
  if (calme()) return fin();
  f.mouvement = f.animate([{ transform: `translateY(${depuis}px)` }, { transform: "translateY(100%)" }], { duration: 260, easing: "cubic-bezier(0.4, 0, 0.8, 0.6)" });
  f.mouvement.onfinish = fin;
}

// ---------- Gestes au doigt : tirer la feuille, tenir pour effacer, lire la courbe ----------

function brancherGestes() {
  document.addEventListener("gesturestart", (e) => e.preventDefault()); // pas de zoom à deux doigts (Safari)
  $("#cherche").addEventListener("input", (e) => filtrer(e.target.value));
  $("#cherche").addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.target.blur(); // range le clavier, garde les résultats
    if (e.key === "Escape") basculerRecherche(false);
  });

  // Feuille : en haut du texte, la tirer vers le bas la ferme, comme sur iPhone.
  const f = $("#feuille");
  let y0 = null, dy = 0, t0 = 0;
  f.addEventListener("touchstart", (e) => {
    y0 = f.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
    dy = 0;
    t0 = e.timeStamp;
  }, { passive: true });
  f.addEventListener("touchmove", (e) => {
    if (y0 === null) return;
    dy = e.touches[0].clientY - y0;
    if (dy <= 0) {
      y0 = null; // vers le haut : la feuille défile normalement
      f.style.transform = "";
      return;
    }
    if (e.cancelable) e.preventDefault();
    f.style.transform = `translateY(${dy}px)`;
  }, { passive: false });
  const lacher = (e) => {
    if (y0 === null || dy <= 0) return;
    y0 = null;
    f.style.transform = "";
    const vitesse = dy / Math.max(1, e.timeStamp - t0); // px par ms
    if (e.type === "touchend" && (dy > 130 || (dy > 30 && vitesse > 0.6))) fermerFeuille(dy);
    else if (!calme()) f.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 300, easing: SORTIE });
  };
  f.addEventListener("touchend", lacher);
  f.addEventListener("touchcancel", lacher);

  // « Remise à zéro » : tenir 0,9 s efface tout de suite ; un simple toucher ouvre la confirmation.
  let tenue = null;
  let avale = false;
  const finTenue = () => {
    clearTimeout(tenue);
    $(".btn-tenir.tient")?.classList.remove("tient");
  };
  document.addEventListener("pointerdown", (e) => {
    avale = false;
    const b = e.target.closest?.(".btn-tenir");
    if (!b || e.button) return;
    b.classList.add("tient");
    tenue = setTimeout(() => {
      finTenue();
      avale = true;
      verifierJour();
      razManuelle();
    }, 880);
  });
  for (const t of ["pointerup", "pointercancel"]) document.addEventListener(t, finTenue);
  // Le clic qui suit un appui tenu ne doit rien déclencher d'autre.
  document.addEventListener("click", (e) => {
    if (!avale) return;
    avale = false;
    e.stopPropagation();
    e.preventDefault();
  }, true);
  document.addEventListener("contextmenu", (e) => e.target.closest?.(".btn-tenir") && e.preventDefault());

  // Courbe : le doigt glisse, la bulle donne la pesée la plus proche et penche selon la vitesse.
  let boite = null, xAvant = 0, tAvant = 0, repos;
  const lire = (e) => {
    const svg = boite.querySelector("svg");
    const r = svg.getBoundingClientRect();
    const echelle = r.width / svg.viewBox.baseVal.width;
    const points = [...svg.querySelectorAll(".c-point")];
    const ecart = (p) => Math.abs(p.cx.baseVal.value * echelle - (e.clientX - r.left));
    const p = points.reduce((a, b) => (ecart(b) < ecart(a) ? b : a));
    points.forEach((x) => x.classList.toggle("lu", x === p));
    const bulle = boite.querySelector(".bulle");
    bulle.hidden = false;
    bulle.textContent = p.dataset.lecture;
    bulle.style.setProperty("--x", `${p.cx.baseVal.value * echelle}px`);
    bulle.style.setProperty("--y", `${p.cy.baseVal.value * echelle}px`);
    const vitesse = (e.clientX - xAvant) / Math.max(8, e.timeStamp - tAvant);
    xAvant = e.clientX;
    tAvant = e.timeStamp;
    bulle.style.setProperty("--pente", `${Math.max(-18, Math.min(18, -vitesse * 14)).toFixed(1)}deg`);
    clearTimeout(repos);
    repos = setTimeout(() => bulle.style.setProperty("--pente", "0deg"), 90);
  };
  document.addEventListener("pointerdown", (e) => {
    boite = e.target.closest?.(".courbe-boite") ?? null;
    if (!boite) return;
    xAvant = e.clientX;
    tAvant = e.timeStamp;
    lire(e);
  });
  document.addEventListener("pointermove", (e) => boite && lire(e));
  for (const t of ["pointerup", "pointercancel"])
    document.addEventListener(t, () => {
      if (!boite) return;
      boite.querySelector(".bulle").hidden = true;
      boite.querySelector(".lu")?.classList.remove("lu");
      boite = null;
    });
}

let toastAnnuler = null;
let toastMinuteur = null;
function toast(message, annuler, duree = 5000) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(message)}</span>${annuler ? '<button class="btn" data-act="annuler">Annuler</button>' : ""}`;
  toastAnnuler = annuler || null;
  t.classList.add("visible");
  clearTimeout(toastMinuteur);
  toastMinuteur = setTimeout(cacherToast, duree);
}
function cacherToast() {
  $("#toast").classList.remove("visible");
  toastAnnuler = null;
}

// ---------- Dates lisibles ----------

const enDate = (j) => new Date(...j.split("-").map((x, i) => Number(x) - (i === 1 ? 1 : 0)));
const dateLongue = (j) => enDate(j).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const dateCourte = (j) => enDate(j).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "2-digit" });

// ---------- Gestes ----------

const ACTIONS = {
  explication: (b) => ouvrirExplication(b.dataset.cle),
  "bilan-vue": (b) => {
    const avant = ui.bilanVue;
    ui.bilanVue = b.dataset.vue;
    ui.lundi = null; // retour à la semaine en cours
    rafraichir();
    if (avant !== ui.bilanVue) rejouer($("#vue-bilan .segment"), (s) => s.style.setProperty("--i", avant === "semaine" ? 1 : 0), (s) => s.style.removeProperty("--i"));
  },
  semaine: (b) => {
    const actuel = C.lundiDe(etat.jour);
    const l = C.decalerJour(ui.lundi ?? actuel, Number(b.dataset.d));
    ui.lundi = l > actuel ? actuel : l; // pas après la semaine en cours
    rafraichir();
  },
  exporter: () => exporterSemaine(),
  onglet: (b) => allerOnglet(b.dataset.onglet),
  categorie: (b) => {
    const ouvert = b.getAttribute("aria-expanded") === "true";
    b.setAttribute("aria-expanded", String(!ouvert));
    deplier(b.nextElementSibling, !ouvert);
  },
  chercher: () => basculerRecherche(!$(".titre-rang").classList.contains("ouvert")),
  aliment: (b) => basculerAliment(b.dataset.id),
  ajouter: (b) => ajouter(b.dataset.id, Number(b.dataset.q), b, b.dataset.unite, b.closest(".aliment")?.dataset.taille),
  taille: (b) => {
    const el = b.closest(".aliment");
    el.dataset.taille = b.dataset.taille;
    el.querySelectorAll('[data-act="taille"]').forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  },
  "ajouter-g": (b) => ajouterGrammes(b.dataset.id),
  "mode-q": (b) => {
    const el = $(`.aliment[data-id="${b.dataset.id}"]`);
    const grammes = b.dataset.mode === "grammes";
    el.querySelector(".q-pieces").hidden = grammes;
    el.querySelector(".q-grammes").hidden = !grammes;
    el.querySelectorAll('[data-act="mode-q"]').forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  },
  fiche: (b) => ouvrirFiche(b.dataset.id),
  fermer: () => fermerFeuille(),
  supprimer: (b) => supprimer(b.dataset.id),
  raz: () => demanderRaz(),
  "raz-ok": () => razManuelle(),
  annuler: () => {
    const f = toastAnnuler;
    cacherToast();
    f?.();
  },
  manquants: (b) => {
    const c = b.dataset.cle;
    ui.manquantsOuverts.has(c) ? ui.manquantsOuverts.delete(c) : ui.manquantsOuverts.add(c);
    b.setAttribute("aria-expanded", String(ui.manquantsOuverts.has(c)));
    b.nextElementSibling.hidden = !ui.manquantsOuverts.has(c);
  },
  exercice: (b) => {
    const { id } = b.dataset;
    const ex = new Set(etat.activite.exercices || []);
    ex.has(id) ? ex.delete(id) : ex.add(id);
    // Garder l'ordre de la liste des exercices.
    etat.activite.exercices = activite.exercices.map((e) => e.id).filter((x) => ex.has(x));
    // Nombre habituel au départ, écrit dans la journée : changer la liste plus tard ne changera pas les jours passés.
    etat.activite.series = { ...etat.activite.series, [id]: activite.exercices.find((e) => e.id === id).series };
    sauver();
    rafraichir();
    const ligne = $(`.exercice[data-id="${id}"]`);
    const inverser = (el) => el.classList.toggle("coche");
    rejouer(ligne, inverser, inverser);
    const choix = ligne.querySelector(".exercice-choix");
    choix.hidden = ex.has(id);
    deplier(choix, ex.has(id));
  },
  series: (b) => {
    const { id, n } = b.dataset;
    const avant = C.salleDuJour(activite, etat.activite).exercices.find((e) => e.id === id)?.series;
    if (!avant) return; // touché pendant que le choix se referme
    etat.activite.series = { ...etat.activite.series, [id]: Number(n) };
    sauver();
    rafraichir();
    rejouer($(`.exercice[data-id="${id}"] .segment`), (s) => s.style.setProperty("--i", avant - 1), (s) => s.style.setProperty("--i", n - 1));
  },
  "tout-decocher": () => {
    etat.activite.exercices = [];
    etat.activite.series = {};
    sauver();
    rafraichir();
  },
  creatine: () => {
    etat.activite.creatine = !etat.activite.creatine;
    sauver();
    rafraichir();
    const inverser = (el) => el.classList.toggle("cochee");
    rejouer($('[data-act="creatine"]'), inverser, inverser);
  },
  "enregistrer-poids": () => {
    // Le texte du champ fait foi, même si le « change » n'est pas encore passé.
    const champPoids = $("#p-brouillon");
    if (!surSaisie(champPoids)) return;
    verifierJour();
    etat.pesees = etat.pesees.filter((p) => p.date !== etat.jour).concat({ date: etat.jour, kg: ui.poids });
    sauver();
    rafraichir();
    $('[data-act="enregistrer-poids"]').classList.add("flash");
    toast(`Pesée enregistrée : ${C.formater(ui.poids, "g")} kg`);
  },
  "suppr-pesee": (b) => {
    const i = etat.pesees.findIndex((p) => p.date === b.dataset.date);
    if (i < 0) return;
    const [p] = etat.pesees.splice(i, 1);
    sauver();
    rafraichir();
    toast(`Pesée du ${dateCourte(p.date)} supprimée`, () => {
      etat.pesees.push(p);
      sauver();
      rafraichir();
    });
  },
  mg: (b) => {
    etat.reglages.masseGrasse = Math.min(60, Math.max(3, Math.round((etat.reglages.masseGrasse + Number(b.dataset.d)) * 2) / 2));
    sauver();
    rafraichir();
  },
};

function surClic(ev) {
  const b = ev.target.closest("[data-act]");
  if (!b || !ACTIONS[b.dataset.act]) return;
  // Chaque geste commence par vérifier la date : un ajout après minuit va dans la bonne journée. Sauf ceux qui ne notent
  // rien de nouveau ; le nombre de séries, lui, corrige la journée affichée.
  if (!["series", "annuler", "fermer", "onglet", "categorie", "chercher", "aliment", "fiche", "manquants", "explication", "mode-q", "taille"].includes(b.dataset.act)) verifierJour();
  ACTIONS[b.dataset.act](b);
}

demarrer().catch((e) => {
  document.querySelector("#app").innerHTML = `<p class="alerte">Impossible de charger les données : ${esc(e.message)}</p>`;
  console.error(e);
});
