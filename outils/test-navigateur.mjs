// Tests dans un vrai navigateur (Edge headless via playwright-core), au format téléphone, par de vrais touchers.
//   1. ajout, suppression, annulation (4 cas recalculés à la main)   2. toute la grille
//   3. donnée manquante   4. persistance   5. remise à zéro manuelle   6. minuit (fausse horloge)
//   7. dépense, app Santé, affichage 375 px, thème sombre, hors ligne, zoom, réseau, console, stockage indisponible
//   9. semaine : soldes, repères santé, moyennes, export   10. explications
//   13. recherche et gestes : tenir pour effacer, tirer la feuille, lire la courbe, « Réduire les animations »
//   16. salle : choix de 1 à 4 séries, minuit, semaine à cheval sur deux années
// Lancer : node outils/test-navigateur.mjs   (captures d'écran dans outils/captures/)
//
// Accès de test : les totaux à pleine précision sont lus dans les attributs data-total de l'interface
// (lignes du Bilan « [data-cle] », en-tête « #e-kcal »…, dépense « #a-depense »). Aucun code de test dans l'appli.
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { demarrerServeur } from "./serveur.mjs";

const racine = join(dirname(fileURLToPath(import.meta.url)), "..");
const captures = join(racine, "outils", "captures");
mkdirSync(captures, { recursive: true });
const FOODS = JSON.parse(readFileSync(join(racine, "donnees", "foods.json"), "utf8"));

let echecs = 0;
let total = 0;
function verif(cond, msg, detail = "") {
  total++;
  if (cond) console.log("  ok   " + msg);
  else {
    echecs++;
    console.error("  ÉCHEC " + msg + (detail ? ` → ${detail}` : ""));
  }
}
const proche = (a, b) => typeof a === "number" && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
// Texte affiché, espaces insécables ramenées à des espaces simples.
const net = (s) => s.replace(/[\u00a0\u202f]/g, " ");
const lu = async (loc) => net(await loc.textContent());

const serveur = await demarrerServeur(0);
const BASE = `http://127.0.0.1:${serveur.address().port}/`;
const nav = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch({ channel: "chrome" }));
const erreursJs = [];
const requetesExternes = [];
let dialogues = 0;

const TELEPHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "fr-FR" };
async function nouveauContexte(opts = {}) {
  const ctx = await nav.newContext({ ...TELEPHONE, ...opts });
  ctx.on("request", (r) => {
    const u = new URL(r.url());
    // Seules les requêtes réseau comptent (pas data:, blob:, ni les pages internes du navigateur comme edge://downloads).
    if (/^(https?|wss?):$/.test(u.protocol) && !["127.0.0.1", "localhost"].includes(u.hostname)) requetesExternes.push(r.url());
  });
  const page = await ctx.newPage();
  surveiller(page);
  return { ctx, page };
}
function surveiller(page) {
  page.on("pageerror", (e) => erreursJs.push(e.message));
  page.on("console", (m) => m.type() === "error" && erreursJs.push(m.text()));
  page.on("dialog", (d) => {
    dialogues++;
    d.dismiss();
  });
}

// ---------- Gestes ----------
const toucher = (loc) => loc.tap();
const onglet = (page, nom) => toucher(page.locator(`.onglets [data-onglet="${nom}"]`));
async function ouvrir(page) {
  await page.goto(BASE);
  await page.locator(".aliment").first().waitFor({ state: "attached" });
}
async function ajouter(page, id, q) {
  const al = page.locator(`.aliment[data-id="${id}"]`);
  if (await al.locator(".quantites").isHidden()) await toucher(al.locator(".al-nom"));
  // Boutons de l'unité de l'aliment (pas les boutons de grammes d'un aliment en pièces).
  await toucher(al.locator(`.q[data-q="${q}"]:not([data-unite])`));
}
// La feuille se referme en glissant : on attend la fin du mouvement.
async function fermer(page) {
  await toucher(page.locator('#feuille [data-act="fermer"]'));
  await page.locator("#feuille").waitFor({ state: "hidden" });
}
const annulerToast = (page) => toucher(page.locator('#toast.visible [data-act="annuler"]'));
// Totaux du Bilan à pleine précision : { cle: { total, incomplet } }.
const totaux = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll("#vue-bilan .ligne-nut[data-cle]")].map((el) => [
        el.dataset.cle,
        { total: el.dataset.total === "" ? null : Number(el.dataset.total), incomplet: el.dataset.incomplet === "1" },
      ]),
    ),
  );
const etatStocke = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("suivi-nutrition-v1")));
const histoStocke = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("suivi-nutrition-historique") || "[]"));
async function regler(page, act, d, n) {
  for (let i = 0; i < n; i++) await toucher(page.locator(`[data-act="${act}"][data-d="${d}"]`));
}
// Saisie au clavier : on tape le texte puis Entrée (qui valide le champ).
async function saisir(page, id, texte) {
  const champ = page.locator(`#${id}`);
  await toucher(champ);
  await champ.fill(texte);
  await champ.press("Enter");
}
async function peser(page, kg) {
  await onglet(page, "poids");
  const champ = page.locator("#p-brouillon");
  await toucher(champ);
  await champ.fill(typeof kg === "string" ? kg : String(kg).replace(".", ",")); // nombre : virgule ; texte : tel quel
  await toucher(page.locator('[data-act="enregistrer-poids"]'));
}

// Vérifie un ensemble de totaux attendus (nombres littéraux).
function verifTotaux(t, attendus, cas) {
  const faux = Object.entries(attendus).filter(([c, v]) => !proche(t[c]?.total, v));
  verif(faux.length === 0, `${cas} : ${Object.keys(attendus).join(", ")}`, faux.map(([c, v]) => `${c} = ${t[c]?.total} au lieu de ${v}`).join(" ; "));
}

// =================== 1. AJOUT, SUPPRESSION, ANNULATION ===================
console.log("\n1. Ajout, suppression et annulation (calculs à la main)");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  // Cas 1 : 2 œufs = 2 × 50 g = 100 g de « Oeuf dur » (Ciqual 22010), teneurs brutes du XML pour 100 g :
  // énergie 134 kcal, protéines 13,5 g, glucides 0,52 g, lipides 8,62 g, B12 1,11 µg, fer 1,72 mg, calcium 41 mg,
  // sélénium 23,8 µg (« Oeuf à la coque », 22014), potassium 120 mg, vitamine C 0 → apports = teneurs × 100/100.
  await ajouter(page, "oeuf", 2);
  verif((await lu(page.locator("#toast.visible"))).includes("Ajouté : 2 œufs"), "toast « Ajouté : 2 œufs » avec Annuler");
  verif(proche(Number(await page.locator("#e-kcal").getAttribute("data-total")), 134), "en-tête : 134 kcal tout de suite");
  verif(await page.locator("#e-incomplet").isHidden(), "en-tête : pas de marqueur « incomplet » (macros complètes)");
  verifTotaux(await totaux(page), { energie: 134, proteines: 13.5, glucides: 0.52, lipides: 8.62, vitB12: 1.11, fer: 1.72, calcium: 41, selenium: 23.8, potassium: 120, vitC: 0 }, "cas 1 (2 œufs)");

  // Cas 2 : + 1 kiwi vert = 90,8 g de « Kiwi, chair sans peau, avec pépins, cru » (13021) : énergie 60,9 ; protéines 0,88 ;
  // glucides 11 ; lipides 0,6 ; vit. C 81,9 mg ; calcium 29 mg ; fer 0,16 mg ; potassium 290 mg ; sélénium « < 20 » (0) ; B12 0.
  // Apports kiwi : 90,8 × 60,9 / 100 = 55,2972 kcal ; 0,79904 g P ; 9,988 g G ; 0,5448 g L ; 74,3652 mg C ;
  // 26,332 mg Ca ; 0,14528 mg Fe ; 263,32 mg K.
  // Totaux : 134 + 55,2972 = 189,2972 kcal ; P 14,29904 ; G 10,508 ; L 9,1648 ; C 74,3652 ; Ca 67,332 ; Fe 1,86528 ; K 383,32 ; Se 23,8 ; B12 1,11.
  await ajouter(page, "kiwi_vert", 1);
  verifTotaux(await totaux(page), { energie: 189.2972, proteines: 14.29904, glucides: 10.508, lipides: 9.1648, vitC: 74.3652, calcium: 67.332, fer: 1.86528, potassium: 383.32, selenium: 23.8, vitB12: 1.11 }, "cas 2 (+ 1 kiwi vert)");

  // Cas 3 : + 200 g de côte de porc pesée avec l'os, part comestible 0,66 → 132 g de « Porc, côte crue » (28100) :
  // énergie 164 → 216,48 kcal ; protéines 19,8 → 26,136 g ; fer 0,66 → 0,8712 mg ; potassium 350 → 462 mg ;
  // calcium 7,05 → 9,306 mg ; B12 0,35 → 0,462 µg ; vitamine C 0 ;
  // sélénium 6,57 µg (morceau voisin, Ciqual 28104, la côte étant notée « < 40 ») → 8,6724 µg.
  // Totaux : 189,2972 + 216,48 = 405,7772 kcal ; P 14,29904 + 26,136 = 40,43504 ; Fe 1,86528 + 0,8712 = 2,73648 ;
  // K 383,32 + 462 = 845,32 ; Ca 67,332 + 9,306 = 76,638 ; B12 1,11 + 0,462 = 1,572 ; C 74,3652 ; Se 23,8 + 8,6724 = 32,4724.
  await ajouter(page, "cote_porc", 200);
  const cas3 = { energie: 405.7772, proteines: 40.43504, fer: 2.73648, potassium: 845.32, calcium: 76.638, vitB12: 1.572, vitC: 74.3652, selenium: 32.4724 };
  verifTotaux(await totaux(page), cas3, "cas 3 (+ 200 g de côte de porc)");

  // Cas 4 : on supprime la ligne des œufs dans le Journal → il reste kiwi + porc :
  // 55,2972 + 216,48 = 271,7772 kcal ; P 0,79904 + 26,136 = 26,93504 ; C 74,3652 ; Ca 26,332 + 9,306 = 35,638 ;
  // Fe 0,14528 + 0,8712 = 1,01648 ; K 263,32 + 462 = 725,32 ; B12 0,462 ; Se 8,6724.
  await onglet(page, "journal");
  verif((await page.locator(".j-ligne").count()) === 3, "journal : 3 lignes");
  const ligneOeuf = page.locator(".j-ligne", { hasText: "Œuf dur" });
  verif((await ligneOeuf.textContent()).includes("134"), "journal : la ligne des œufs affiche 134 kcal");
  await toucher(ligneOeuf.locator('[data-act="supprimer"]'));
  verifTotaux(await totaux(page), { energie: 271.7772, proteines: 26.93504, vitC: 74.3652, calcium: 35.638, fer: 1.01648, potassium: 725.32, vitB12: 0.462, selenium: 8.6724 }, "cas 4 (œufs supprimés)");
  await annulerToast(page);
  verifTotaux(await totaux(page), cas3, "suppression annulée : retour au cas 3");
  verif((await page.locator(".j-ligne").first().textContent()).includes("Côte de porc"), "journal : ligne restaurée à sa place (le plus récent en haut)");
  // Ajout annulé : une banane puis « Annuler » ne change rien.
  await onglet(page, "aliments");
  await ajouter(page, "banane", 1);
  verif(!proche((await totaux(page)).energie.total, cas3.energie), "banane ajoutée");
  await annulerToast(page);
  verifTotaux(await totaux(page), cas3, "ajout de la banane annulé");
  verif((await etatStocke(page)).journal.length === 3, "stockage : 3 entrées");
  await onglet(page, "journal");
  await ctx.close();
}

// Teneur pour 100 g attendue (règles de l'audit, réécrites ici sans calculs.js) :
// cuisson → lipides et acides gras × rétention, énergie − 9 × lipides × (1 − rétention) ;
// produit étiqueté → acides gras × facteur_acides_gras, sauf ceux que l'étiquette donne elle-même (graisses saturées).
const ACIDES_GRAS = ["ags", "oleique", "linoleique", "arachidonique", "ala", "epa", "dha"];
function teneurAttendue(al, cle) {
  const { v, source } = al.valeurs[cle];
  if (v === null) return null;
  const ret = al.cuisson ? al.cuisson.retention_lipides : 1;
  if (ACIDES_GRAS.includes(cle)) return v * (source === "etiquette" ? 1 : al.facteur_acides_gras ?? 1) * ret;
  if (cle === "lipides") return v * ret;
  if (cle === "energie" && al.cuisson) return v - 9 * al.valeurs.lipides.v * (1 - ret);
  return v;
}

// =================== 2. TOUTE LA GRILLE ===================
console.log("\n2. Toute la grille (chaque aliment, chaque quantité, chaque nutriment)");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  let essais = 0;
  let essaisG = 0;
  let essaisTailles = 0;
  const erreurs = [];
  // Nutriments de la vue Jour (la viande hors volaille n'est que dans la semaine).
  const duJour = FOODS.nutriments.filter((n) => !n.semaine);
  // Vérifie l'ajout de q (pièces ou grammes) : quantité × poids × part comestible × v / 100 pour chaque nutriment.
  async function controler(al, q, poids) {
    {
      const t = await totaux(page);
      for (const n of duJour) {
        const v = teneurAttendue(al, n.cle);
        // Attendu : quantité × poids × part comestible × v / 100 ; null → rien ajouté (0) et total marqué incomplet.
        const att = v === null ? 0 : (q * poids * al.part_comestible * v) / 100;
        if (t[n.cle].total !== att || t[n.cle].incomplet !== (v === null)) erreurs.push(`${al.id} × ${q} ${n.cle} : ${t[n.cle].total} au lieu de ${att}`);
      }
      await annulerToast(page);
      if ((await page.locator("#e-kcal").getAttribute("data-total")) !== "0") erreurs.push(`${al.id} × ${q} : pas revenu à 0`);
    }
  }
  for (const al of FOODS.aliments) {
    const qs = [...al.quantites, ...(al.ajustement_g ? [al.ajustement_g] : [])];
    for (const q of qs) {
      await ajouter(page, al.id, q);
      await controler(al, q, al.unite === "g" ? 1 : al.poids_unite_g);
      essais++;
    }
    // Tailles (tomates cerises) : chaque nombre pour chaque taille, poids de la taille.
    for (const t of al.tailles ?? []) {
      const bloc = page.locator(`.aliment[data-id="${al.id}"]`);
      await toucher(bloc.locator(`[data-act="taille"][data-taille="${t.id}"]`));
      for (const q of al.quantites) {
        await toucher(bloc.locator(`.q[data-q="${q}"]:not([data-unite])`));
        await controler(al, q, t.poids_g);
        essaisTailles++;
      }
    }
    if (al.unite === "g" || al.unite === "L") continue; // pas d'onglet « Grammes »
    // Aliment en pièces, onglet « Grammes » : grammes × 1 × part comestible × v / 100 (jamais × poids d'une pièce).
    const bloc = page.locator(`.aliment[data-id="${al.id}"]`);
    await toucher(bloc.locator('[data-act="mode-q"][data-mode="grammes"]'));
    for (const g of al.quantites_g ?? [50, 100, 150, 200, 250, 300]) {
      await toucher(bloc.locator(`.q[data-unite="g"][data-q="${g}"]`));
      await controler(al, g, 1);
      essaisG++;
    }
  }
  verif(erreurs.length === 0, `${essais} boutons × ${duJour.length} nutriments : valeur exacte (égalité stricte)`, erreurs.slice(0, 5).join(" ; "));
  verif(essais === FOODS.aliments.reduce((n, a) => n + a.quantites.length + (a.ajustement_g ? 1 : 0), 0), "tous les boutons testés, « +25 g » compris");
  const attendusG = FOODS.aliments.filter((a) => a.unite !== "g" && a.unite !== "L").reduce((n, a) => n + (a.quantites_g ?? [50, 100, 150, 200, 250, 300]).length, 0);
  verif(essaisG === attendusG && essaisG > 0, `${essaisG} boutons de grammes des aliments en pièces, tous testés avec la grille`);
  verif(essaisTailles === 20, `tomates cerises : ${essaisTailles} boutons (10 nombres × 2 tailles), poids de chaque taille`);
  verif(FOODS.aliments.some((a) => a.cuisson) && FOODS.aliments.filter((a) => a.facteur_acides_gras !== undefined).length > 5, "la grille couvre la cuisson et le facteur des acides gras");
  await ctx.close();
}

// =================== 3. DONNÉE MANQUANTE ===================
console.log("\n3. Donnée manquante");
{
  // foods.json n'a plus de case vide : on sert une copie où l'échine n'a plus ni vitamine C ni sélénium.
  const { ctx, page } = await nouveauContexte({ serviceWorkers: "block" });
  await page.route("**/donnees/foods.json", (r) => {
    const f = structuredClone(FOODS);
    const echine = f.aliments.find((a) => a.id === "echine_porc").valeurs;
    for (const c of ["vitC", "selenium"]) echine[c] = { ...echine[c], v: null, brut: "absent", trace: false };
    r.fulfill({ json: f });
  });
  await ouvrir(page);
  await ajouter(page, "echine_porc", 200);
  await ajouter(page, "orange", 1);
  await onglet(page, "bilan");
  const ligne = page.locator('#vue-bilan .ligne-nut[data-cle="vitC"]');
  verif((await ligne.getAttribute("data-incomplet")) === "1", "vitamine C : marquée incomplète");
  verif(await page.locator("#e-incomplet").isHidden(), "en-tête : macros de l'échine complètes, pas de marqueur");
  // Orange 13034 : 131 g × vit. C v/100 ; l'échine n'ajoute rien.
  const vOrange = FOODS.aliments.find((a) => a.id === "orange").valeurs.vitC.v;
  verif(Number(await ligne.getAttribute("data-total")) === (131 * vOrange) / 100, "vitamine C : total partiel = apport de l'orange");
  const bouton = ligne.locator('[data-act="manquants"]');
  verif((await bouton.textContent()).trim() === "incomplet", "marqueur « incomplet » visible");
  verif(await ligne.locator(".manquants").isHidden(), "liste des aliments manquants repliée");
  await toucher(bouton);
  const texte = await ligne.locator(".manquants").textContent();
  verif(texte.includes("Côte d'échine de porc") && !texte.includes("Orange") && (await page.locator("#feuille").isHidden()), "le toucher nomme « Côte d'échine de porc » (et pas l'orange), sans ouvrir l'explication", texte);
  const incomplets = await page.locator('#vue-bilan .ligne-nut[data-incomplet="1"]').evaluateAll((els) => els.map((e) => e.dataset.cle).join());
  verif(incomplets === "vitC,selenium", "« incomplet » exactement là où une donnée manque", incomplets);
  // Fiche de l'échine : null affiché « non disponible », jamais 0.
  await onglet(page, "aliments");
  await toucher(page.locator('.al-info[data-id="echine_porc"]'));
  verif((await page.locator('#feuille .fiche-ligne[data-cle="vitC"]').textContent()).includes("non disponible"), "fiche : vitamine C « non disponible »");
  verif((await page.locator('#feuille .fiche-ligne[data-cle="energie"]').textContent()).includes("Ciqual 28302"), "fiche : provenance Ciqual 28302");
  await fermer(page);
  verif(await page.locator("#feuille").isHidden(), "fiche refermée");
  await ctx.close();
  // Le vrai fichier : ces deux aliments ne laissent rien d'incomplet.
  const vrai = await nouveauContexte();
  await ouvrir(vrai.page);
  await ajouter(vrai.page, "echine_porc", 200);
  await ajouter(vrai.page, "orange", 1);
  verif((await vrai.page.locator('#vue-bilan .ligne-nut[data-incomplet="1"]').count()) === 0, "vrais fichiers : tous les totaux sont complets");
  await vrai.ctx.close();
}

// =================== 4. PERSISTANCE ===================
console.log("\n4. Persistance après rechargement");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  await ajouter(page, "riz_complet", 100);
  await ajouter(page, "filet_poulet", 150);
  await peser(page, 81.3);
  await onglet(page, "activite");
  await saisir(page, "a-sante", "412");
  await toucher(page.locator('[data-act="exercice"][data-id="leg_extension"]'));
  await toucher(page.locator('[data-act="exercice"][data-id="leg_curl"]'));
  await toucher(page.locator('[data-act="creatine"]'));
  const avant = await totaux(page);
  await page.reload();
  await page.locator(".aliment").first().waitFor({ state: "attached" });
  const apres = await totaux(page);
  verif(JSON.stringify(avant) === JSON.stringify(apres), "totaux identiques après rechargement");
  verif((await page.locator("#vue-journal .j-ligne").count()) === 2, "journal : 2 lignes après rechargement");
  verif((await page.locator("#a-sante").getAttribute("data-valeur")) === "412" && (await page.locator("#a-sante").inputValue()) === "412", "activité : 412 kcal actives conservées");
  verif((await page.locator('[data-act="exercice"][aria-pressed="true"]').evaluateAll((b) => b.map((x) => x.dataset.id).join())) === "leg_extension,leg_curl" && (await page.locator("#salle-total").getAttribute("data-series")) === "7", "exercices cochés conservés (leg extension, leg curl : 7 séries)");
  verif((await page.locator('[data-act="creatine"]').getAttribute("aria-pressed")) === "true", "créatine conservée");
  verif((await page.locator(".pesees tbody tr").count()) === 1 && (await page.locator("#p-brouillon").getAttribute("data-valeur")) === "81.3", "pesée 81,3 kg conservée et préremplie");
  // Nouvelle page dans le même navigateur (appli fermée puis rouverte).
  const p2 = await ctx.newPage();
  surveiller(p2);
  await ouvrir(p2);
  verif((await p2.locator("#vue-journal .j-ligne").count()) === 2, "appli rouverte : journal conservé");
  await ctx.close();
}

// =================== 5. REMISE À ZÉRO MANUELLE ===================
console.log("\n5. Remise à zéro manuelle puis annulation");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  await ajouter(page, "avocat", 0.5);
  await ajouter(page, "pomme", 2);
  await peser(page, 75);
  await onglet(page, "activite");
  await saisir(page, "a-sante", "35");
  await toucher(page.locator('[data-act="exercice"][data-id="tirage_vertical"]'));
  const avant = { t: await totaux(page), etat: await etatStocke(page), histo: await histoStocke(page) };
  await onglet(page, "journal");
  await toucher(page.locator('[data-act="raz"]'));
  verif(await page.locator("#feuille").isVisible(), "confirmation dans une feuille (pas de window.confirm)");
  await toucher(page.locator('#feuille [data-act="raz-ok"]'));
  verif((await page.locator(".j-ligne").count()) === 0 && (await page.locator("#e-kcal").getAttribute("data-total")) === "0", "journal vidé, total à 0");
  const e1 = await etatStocke(page);
  verif(e1.activite.sante === 0 && e1.activite.exercices.length === 0 && e1.pesees.length === 1, "activité vidée (exercices compris), pesée gardée");
  verif((await histoStocke(page)).at(-1).activite.exercices.join() === "tirage_vertical", "exercices gardés dans l'archive de la remise à zéro");
  const h1 = await histoStocke(page);
  verif(h1.length === avant.histo.length + 1 && h1.at(-1).motif === "manuel" && h1.at(-1).journal.length === 2, "journée archivée avant la remise à zéro");
  verif((await page.locator("#toast.visible").textContent()).includes("Annuler"), "toast « Annuler » affiché");
  await page.waitForTimeout(3000);
  verif(await page.locator("#toast.visible").isVisible(), "toast encore là après 3 s (durée ~8 s)");
  await annulerToast(page);
  verif(JSON.stringify(await totaux(page)) === JSON.stringify(avant.t), "annulation : totaux revenus");
  verif(JSON.stringify(await etatStocke(page)) === JSON.stringify(avant.etat), "annulation : journal, activité et pesées revenus à l'identique");
  verif(JSON.stringify(await histoStocke(page)) === JSON.stringify(avant.histo), "annulation : historique revenu (pas d'archive en double)");
  await ctx.close();
}

// =================== 6. MINUIT ===================
console.log("\n6. Passage de minuit (fausse horloge)");
{
  const ctx = await nav.newContext(TELEPHONE);
  const page = await ctx.newPage();
  surveiller(page);
  await page.clock.install({ time: new Date(2026, 10, 4, 23, 59, 0) });
  await ouvrir(page);
  await ajouter(page, "oeuf", 3);
  await ajouter(page, "riz_complet", 150);
  await peser(page, 78.4);
  await onglet(page, "activite");
  await saisir(page, "a-sante", "95");
  await toucher(page.locator('[data-act="exercice"][data-id="pec_fly"]'));
  await onglet(page, "journal");
  verif((await page.locator(".j-ligne").count()) === 2 && (await etatStocke(page)).jour === "2026-11-04", "23:59 : 2 ajouts le 4 novembre");
  await page.clock.runFor(2 * 60 * 1000); // l'appli reste ouverte ; la minuterie de 30 s voit minuit passer
  verif((await page.locator(".j-ligne").count()) === 0, "après minuit : journal vide à l'écran");
  verif((await page.locator("#e-kcal").getAttribute("data-total")) === "0", "après minuit : total à 0");
  verif((await page.locator("#vue-journal h2").textContent()).includes("5 novembre"), "après minuit : journal du 5 novembre");
  const e = await etatStocke(page);
  verif(e.jour === "2026-11-05" && e.journal.length === 0 && e.activite.sante === 0, "stockage : nouvelle journée vide");
  const h = await histoStocke(page);
  verif(h.length === 1 && h[0].jour === "2026-11-04" && h[0].motif === "minuit" && h[0].journal.length === 2 && h[0].activite.sante === 95 && h[0].activite.exercices.join() === "pec_fly", "historique : la veille (journal + activité, exercices compris)");
  verif(e.pesees.length === 1 && e.pesees[0].kg === 78.4, "pesée conservée");
  const etatStockage = await ctx.storageState();
  await ctx.close();

  // Appli fermée, rouverte le lendemain soir.
  const ctx2 = await nav.newContext({ ...TELEPHONE, storageState: etatStockage });
  const p2 = await ctx2.newPage();
  surveiller(p2);
  await p2.clock.install({ time: new Date(2026, 10, 6, 20, 15, 0) });
  await ouvrir(p2);
  const e2 = await etatStocke(p2);
  verif(e2.jour === "2026-11-06" && (await p2.locator("#vue-journal h2").textContent()).includes("6 novembre"), "rouverte le 6 : bonne date");
  const h2 = await histoStocke(p2);
  verif(h2.length === 2 && h2[0].jour === "2026-11-04" && h2[0].journal.length === 2 && h2[1].jour === "2026-11-05", "historique conservé (4 novembre intact, 5 archivé)");
  verif(e2.pesees.length === 1 && (await p2.locator(".pesees tbody tr").count()) === 1, "pesées conservées");
  await onglet(p2, "activite");
  verif((await p2.locator("#a-depense").getAttribute("data-total")) !== "", "dépense calculée avec la pesée de l'avant-veille");
  await ctx2.close();
}

// =================== 7. DÉPENSE, APP SANTÉ, AFFICHAGE, HORS LIGNE ===================
console.log("\n7a. Calcul de la dépense");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  await onglet(page, "activite");
  verif((await page.locator("#a-depense").getAttribute("data-total")) === "", "sans pesée : dépense inconnue");
  verif((await page.locator("#vue-activite").textContent()).includes("saisis ton poids"), "sans pesée : invitation à saisir le poids");
  await onglet(page, "bilan");
  verif((await page.locator('#vue-bilan .ligne-nut[data-cle="proteines"] .nut-ref').textContent()).includes("—"), "sans pesée : référence des protéines « — »");
  await peser(page, 80);
  await onglet(page, "activite");
  const dep = async () => Number(await page.locator("#a-depense").getAttribute("data-total"));
  // 80 kg, 15 % : repos 370 + 21,6 × 68 = 1838,8 ; × (36,7 − 3,2 + 1,5)/24 = 1838,8 × 1,4583333333333333 = 2681,5833333333333
  verif(proche(await dep(), 2681.5833333333333), "80 kg, 15 % de masse grasse, sans activité : 2681,58 kcal");
  // Calories actives recopiées de l'app Santé : ajoutées telles quelles.
  await saisir(page, "a-sante", "512");
  verif(proche(await dep(), 2681.5833333333333 + 512) && (await lu(page.locator("#a-depense-carte"))).includes("App Santé512 kcal"), "+ 512 kcal de l'app Santé");
  // Les lignes de la carte s'additionnent : 2 682 + 512 + 0 = 3 194.
  verif((await page.locator("#a-depense dd").allTextContents()).map(net).join("|") === "2 682 kcal|512 kcal|0 kcal|3 194 kcal", "carte de la dépense : journée sédentaire + app Santé + salle = total", (await page.locator("#a-depense dd").allTextContents()).join("|"));
  verif(proche(Number(await page.locator('#vue-bilan .ligne-nut[data-cle="energie"] .solde').getAttribute("data-solde")), -(2681.5833333333333 + 512)), "le Bilan suit aussitôt : solde = 0 − 3 193,58");
  // Salle (80 kg) : 0,12 × 80 = 9,6 kcal par série ; durée affichée 5 min par série.
  // Développé couché 2 + pec fly 3 + élévations latérales aux haltères 3 = 8 séries → 76,8 kcal, ~40 min.
  const total = page.locator("#salle-total");
  verif((await total.textContent()).includes("Touche les exercices faits") && (await page.locator('[data-act="tout-decocher"]').count()) === 0, "aucun exercice coché : pas de bouton « Tout décocher »");
  for (const id of ["developpe_couche", "pec_fly", "elevation_halteres"]) await toucher(page.locator(`[data-act="exercice"][data-id="${id}"]`));
  verif(proche(await dep(), 2681.5833333333333 + 512 + 76.8), "3 exercices, 8 séries : + 76,8 kcal");
  verif((await total.getAttribute("data-series")) === "8" && proche(Number(await total.getAttribute("data-kcal")), 76.8) && (await total.textContent()).includes("3 exercices · 8 séries · ~40 min · +77 kcal"), "total affiché : 3 exercices · 8 séries · ~40 min · +77 kcal", await total.textContent());
  verif((await page.locator('[data-act="exercice"][data-id="pec_fly"]').getAttribute("aria-pressed")) === "true" && (await page.locator(".exercice.coche").count()) === 3, "exercices cochés bien visibles (aria-pressed, 3 cochés)");
  verif((await lu(page.locator('[data-garde="calcul-salle"]'))).includes("0,12 kcal par kg et par série menée à l'échec, soit environ 10 kcal par série à 80,0 kg."), "« Comment c'est calculé » : kcal par série au poids du jour", await lu(page.locator('[data-garde="calcul-salle"]')));
  // Décocher le pec fly : 5 séries → 48 kcal.
  await toucher(page.locator('[data-act="exercice"][data-id="pec_fly"]'));
  verif(proche(await dep(), 2681.5833333333333 + 512 + 48) && (await total.getAttribute("data-series")) === "5", "retoucher décoche : 5 séries, + 48 kcal");
  await toucher(page.locator('[data-act="tout-decocher"]'));
  verif(proche(await dep(), 2681.5833333333333 + 512) && (await page.locator(".exercice.coche").count()) === 0 && (await etatStocke(page)).activite.exercices.length === 0, "« Tout décocher » : plus d'exercice, dépense de la salle à 0");
  // Groupes dans l'ordre, avec leur titre.
  verif((await page.locator(".groupe-exercices h3").allTextContents()).map((t) => t.trim()).join("|") === "💪 Pecs|🏋️ Dos|🎯 Épaules|🦵 Jambes" && (await page.locator(".exercice").count()) === 12, "4 groupes dans l'ordre, 12 exercices");
  // Masse grasse 14 % : repos = 370 + 21,6 × 80 × 0,86 = 1856,08 ; × 1,4583333333333333 = 2706,7833333
  await onglet(page, "poids");
  await regler(page, "mg", "-0.5", 2);
  await onglet(page, "activite");
  verif(proche(await dep(), 1856.08 * 1.4583333333333333 + 512), "masse grasse 14 % : dépense recalculée");
  await onglet(page, "bilan");
  // Protéines en sèche (Afssa 2007) : 1,6 × 80 = 128 g à 2,5 × 80 = 200 g
  verif(/128,0 à 200,0/.test(await page.locator('#vue-bilan .ligne-nut[data-cle="proteines"] .nut-ref').textContent()), "référence des protéines : 128,0 à 200,0 g");

  // Créatine : ne change ni la dépense ni les repères ; l'appli compte les jours et explique.
  await onglet(page, "activite");
  const avant = [await dep(), JSON.stringify(await totaux(page)), await page.locator("#vue-bilan").evaluate((v) => [...v.querySelectorAll(".nut-ref")].map((x) => x.textContent).join())];
  verif((await lu(page.locator("#creatine-jours"))) === "Notée 0 jour sur les 28 derniers.", "créatine : 0 jour au départ");
  await toucher(page.locator('[data-act="creatine"]'));
  const apres = [await dep(), JSON.stringify(await totaux(page)), await page.locator("#vue-bilan").evaluate((v) => [...v.querySelectorAll(".nut-ref")].map((x) => x.textContent).join())];
  verif((await lu(page.locator("#creatine-jours"))) === "Notée 1 jour sur les 28 derniers." && JSON.stringify(avant) === JSON.stringify(apres), "créatine cochée : 1 jour compté, dépense et repères inchangés");
  await toucher(page.locator('details[data-garde="creatine"] summary'));
  const effet = await lu(page.locator('details[data-garde="creatine"]'));
  verif(effet.includes("Dans les calculs, rien.") && effet.includes("Sur la balance, oui.") && effet.includes("À la salle, oui.") && effet.includes("PMID 8828669"), "« Ce que ça change » : calculs, balance, salle, sources");
  await ctx.close();
}

console.log("\n7b. App Santé : hier, chiffre trop élevé, anciens kilomètres");
{
  const { ctx, page } = await nouveauContexte();
  await page.clock.install({ time: new Date(2026, 10, 3, 21, 0, 0) }); // mardi soir
  await ouvrir(page);
  await peser(page, 80);
  await onglet(page, "aliments");
  await ajouter(page, "oeuf", 2); // 134 kcal
  await onglet(page, "activite");
  verif((await page.locator("#a-hier").count()) === 0, "premier jour : pas de champ « Hier »");
  await saisir(page, "a-sante", "300");
  // Au niveau du repos (1 838,8 kcal à 80 kg et 15 %) : c'est sans doute le total de la journée, pas l'énergie active.
  verif(await page.locator("#avis-sante").isHidden(), "300 kcal : pas d'avertissement");
  await saisir(page, "a-sante", "1839");
  verif((await page.locator("#avis-sante").isVisible()) && (await lu(page.locator("#avis-sante"))).includes("« Énergie active »"), "1 839 kcal : « Chiffre élevé », la valeur reste enregistrée");
  await saisir(page, "a-sante", "1838");
  verif(await page.locator("#avis-sante").isHidden(), "1 838 kcal, sous le repos : l'avertissement disparaît");
  await saisir(page, "a-sante", "300");
  // Le lendemain matin : on corrige la veille.
  await page.clock.setSystemTime(new Date(2026, 10, 4, 8, 0, 0));
  await page.clock.runFor(31000);
  verif((await page.locator("#a-sante").inputValue()) === "0" && (await page.locator("#a-hier").inputValue()) === "300", "le lendemain : aujourd'hui à 0, hier à 300");
  await saisir(page, "a-hier", "460,5");
  const h = await histoStocke(page);
  verif(h.at(-1).jour === "2026-11-03" && h.at(-1).activite.sante === 460.5 && (await etatStocke(page)).activite.sante === 0, "« Hier » corrige la journée archivée, pas aujourd'hui");
  await onglet(page, "bilan");
  await toucher(page.locator('[data-act="bilan-vue"][data-vue="semaine"]'));
  verif(proche(Number(await page.locator('.sj[data-date="2026-11-03"]').getAttribute("data-solde")), 134 - 2681.5833333333333 - 460.5), "le bilan de la semaine reprend la correction");
  await onglet(page, "activite");
  await saisir(page, "a-hier", "2500");
  verif(await page.locator("#avis-sante").isVisible(), "hier trop élevé : même avertissement");
  await saisir(page, "a-hier", "460,5");
  await page.reload();
  await page.locator(".aliment").first().waitFor({ state: "attached" });
  verif((await page.locator("#a-hier").inputValue()) === "460,5", "après rechargement : la correction est gardée");
  // Journée commencée avec l'ancienne version (pas, km) : la marche calculée reste, jusqu'à ce qu'un chiffre de l'app Santé la remplace.
  await page.evaluate(() => {
    const e = JSON.parse(localStorage.getItem("suivi-nutrition-v1"));
    e.activite = { pas: 8000, km: 5, exercices: [], creatine: false };
    localStorage.setItem("suivi-nutrition-v1", JSON.stringify(e));
  });
  await page.reload();
  await page.locator(".aliment").first().waitFor({ state: "attached" });
  await onglet(page, "activite");
  const dep = async () => Number(await page.locator("#a-depense").getAttribute("data-total"));
  verif(proche(await dep(), 2681.5833333333333 + 184) && (await lu(page.locator("#a-depense"))).includes("Marche (5,0 km)") && (await page.locator("#a-sante").inputValue()) === "0", "ancienne journée en km : marche de 5 km = 184 kcal, gardée");
  await saisir(page, "a-sante", "250");
  verif(proche(await dep(), 2681.5833333333333 + 250) && !(await lu(page.locator("#a-depense"))).includes("Marche"), "chiffre de l'app Santé : il remplace la marche, sans double compte");
  await ctx.close();
}

console.log("\n7c. Affichage à 375 px, cibles de 48 px, captures");
{
  const { ctx, page } = await nouveauContexte({ viewport: { width: 375, height: 740 } });
  await page.clock.install({ time: new Date(2026, 10, 1, 9, 0, 0) });
  await ouvrir(page);
  // Quelques pesées sur plusieurs jours pour la courbe.
  for (const [j, kg] of [[1, 80.4], [2, 80.1], [3, 80.6], [4, 79.9]]) {
    await page.clock.setSystemTime(new Date(2026, 10, j, 9, 0, 0));
    await peser(page, kg);
  }
  await onglet(page, "aliments");
  await ajouter(page, "oeuf", 2);
  await ajouter(page, "echine_porc", 250);
  await ajouter(page, "pain_graines", 3);
  await onglet(page, "activite");
  for (const id of ["developpe_couche", "developpe_incline_smith", "pec_fly", "elevation_poulie"]) await toucher(page.locator(`[data-act="exercice"][data-id="${id}"]`));
  await page.clock.runFor(10000); // horloge simulée : laisser le dernier toast disparaître avant les captures
  async function controle(nom) {
    const pb = await page.evaluate(() => {
      const larg = document.documentElement.clientWidth;
      const res = [];
      if (document.documentElement.scrollWidth > larg) res.push(`défilement horizontal (${document.documentElement.scrollWidth} > ${larg})`);
      const visible = (el) => {
        const s = getComputedStyle(el);
        const rc = el.getBoundingClientRect();
        return s.visibility !== "hidden" && s.display !== "none" && rc.width > 0 && rc.height > 0 && !el.closest("[hidden], .visuellement-cache, #toast:not(.visible), .table-defil");
      };
      for (const el of document.querySelectorAll("body *")) {
        if (!visible(el)) continue;
        const rc = el.getBoundingClientRect();
        if (rc.right > larg + 0.5 || rc.left < -0.5) res.push(`dépasse : <${el.tagName.toLowerCase()} class="${el.className.baseVal ?? el.className}">`);
      }
      for (const el of document.querySelectorAll("button, summary, a[href]")) {
        if (!visible(el)) continue;
        const rc = el.getBoundingClientRect();
        if (rc.height < 47.5 || rc.width < 47.5) res.push(`cible trop petite : « ${el.textContent.trim().slice(0, 25)} » ${Math.round(rc.width)}×${Math.round(rc.height)}`);
      }
      return res;
    });
    verif(pb.length === 0, `375 px : ${nom}`, pb.slice(0, 6).join(" ; "));
  }
  for (const o of ["aliments", "journal", "bilan", "activite", "poids"]) {
    await onglet(page, o);
    if (o === "aliments") await toucher(page.locator('.aliment[data-id="cote_porc"] .al-nom'));
    await page.locator(`#vue-${o} details`).evaluateAll((ds) => ds.forEach((d) => (d.open = true))); // aides et sources dépliées
    await controle(o);
  }
  verif((await page.locator(".courbe path.c-poids").count()) === 1 && (await page.locator(".courbe circle").count()) === 4 && (await page.locator(".courbe .c-moy").count()) === 0, "courbe SVG : 4 pesées, sans moyenne sur 7 jours");
  verif((await page.locator(".pesees thead").textContent()).includes("Variation") && !(await page.locator(".pesees thead").textContent()).includes("Moy"), "tableau : colonne « Variation », plus de moyenne");
  verif((await page.locator("#vue-poids").textContent()).includes("tendance sur plusieurs semaines"), "note créatine : tendance sur plusieurs semaines");
  verif((await page.locator("#vue-poids").textContent()).includes("créatine"), "note sur la créatine sous la courbe");
  await onglet(page, "aliments");
  await toucher(page.locator('.al-info[data-id="pain_graines"]'));
  await controle("fiche ouverte");
  verif((await lu(page.locator('#feuille .fiche-ligne[data-cle="energie"]'))).includes("Étiquette : fiche produit Système U"), "fiche pain : énergie « Étiquette » (fiche Système U)");
  verif((await page.locator('#feuille .fiche-ligne[data-cle="fer"] .fiche-prov').textContent()).startsWith("Estimé : aliment voisin Ciqual"), "fiche pain : fer « Estimé : aliment voisin »");
  verif((await lu(page.locator('#feuille .fiche-ligne[data-cle="oleique"] .fiche-prov'))).startsWith("Estimé d'après la recette : Ciqual"), "fiche pain : oméga estimés d'après la recette");
  verif((await lu(page.locator('#feuille .fiche-ligne[data-cle="vitB8"] .fiche-prov'))).startsWith("Table allemande BLS 4.0 : "), "fiche pain : biotine de la table allemande");
  const surFiche = FOODS.nutriments.filter((n) => n.groupe !== "aliments").length;
  verif((await page.locator("#feuille .fiche-ligne").count()) === surFiche, `fiche : les ${surFiche} nutriments suivis`);
  await ctx.close();
}

console.log("\n7d. Thème sombre");
{
  const { ctx, page } = await nouveauContexte({ colorScheme: "dark" });
  await ouvrir(page);
  await ajouter(page, "kiwi_jaune", 2);
  await ajouter(page, "lapin", 300);
  const fond = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  verif(fond === "rgb(0, 0, 0)", "fond sombre appliqué", fond);
  await onglet(page, "bilan");
  await ctx.close();
}

console.log("\n7e. Hors ligne (service worker)");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((ok) => navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true }));
  });
  const enCache = await page.evaluate(async () => {
    const cles = await caches.keys();
    const c = await caches.open(cles.find((k) => k.startsWith("suivi-nutrition-")));
    return (await c.keys()).map((r) => new URL(r.url).pathname);
  });
  verif(["/donnees/foods.json", "/donnees/references.json", "/donnees/activite.json", "/icons/icon-192.png", "/calculs.js"].every((f) => enCache.includes(f)), `service worker : ${enCache.length} fichiers en cache, données et icônes comprises`);
  verif(!enCache.some((f) => f.includes("/sources/")), "sources/ jamais en cache");
  await ajouter(page, "brocolis", 300);
  await ctx.setOffline(true);
  await page.reload();
  await page.locator(".aliment").first().waitFor({ state: "attached", timeout: 10000 });
  verif((await page.locator(".aliment").count()) === FOODS.aliments.length, "sans réseau : l'appli s'ouvre avec tous les aliments");
  await ajouter(page, "haricots_verts", 150);
  await onglet(page, "journal");
  verif((await page.locator(".j-ligne").count()) === 2, "sans réseau : ajout possible, journal complet");
  await ctx.close();
}

console.log("\n7f. Unités d'affichage, teneurs brutes, textes visibles");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  await peser(page, 80); // pour afficher la dépense et toutes les références
  await onglet(page, "aliments");
  // 2 œufs = 100 g ; EPA 0,0042 g/100 g (22010) → 0,0042 g, affiché 4,2 mg ; référence 0,25 g → « 250 mg ».
  // Arachidonique 0,1 g/100 g → 0,1 g, affiché 100 mg.
  await ajouter(page, "oeuf", 2);
  await onglet(page, "bilan");
  const epa = page.locator('#vue-bilan .ligne-nut[data-cle="epa"]');
  verif((await epa.locator(".nut-val").textContent()).trim() === "4,2 mg", "EPA : total affiché en mg (4,2 mg)", await epa.locator(".nut-val").textContent());
  verif((await epa.getAttribute("data-total")) === "0.0042", "EPA : data-total en g, pleine précision");
  const refEpa = await epa.locator(".nut-ref").textContent();
  verif(refEpa.includes("250 mg") && !refEpa.includes(" g"), "EPA : référence « 250 mg »", refEpa);
  verif((await page.locator('#vue-bilan .ligne-nut[data-cle="arachidonique"] .nut-val').textContent()).trim() === "100 mg", "arachidonique : 0,1 g affiché 100 mg");
  verif((await page.locator("#vue-bilan .energie").textContent()).includes("facteur 1,4583") && (await lu(page.locator("#vue-bilan .energie"))).includes("salle, 0,12 kcal par kg et par série"), "sources de la dépense au format français (facteur 1,4583 ; salle 0,12)");
  // Eau : 2 œufs = 100 g à 75,9 % d'eau → 0,08 L sur 2,5 L.
  const eau = page.locator('#vue-bilan .ligne-nut[data-cle="eau"]');
  const vEau = FOODS.aliments.find((a) => a.id === "oeuf").valeurs.eau.v;
  verif(Number(await eau.getAttribute("data-total")) === vEau && (await lu(eau.locator(".nut-val"))) === `${String(Math.round(vEau / 10) / 100).replace(".", ",")} L` && (await lu(eau.locator(".nut-ref"))).startsWith("À atteindre : 2,5 L"), "eau : affichée en litres, à atteindre 2,5 L", await lu(eau));
  // Plus aucun rapport entre oméga.
  verif((await page.locator('#vue-bilan [data-cle="omega"], #vue-bilan [data-cle="rapport_la_ala"]').count()) === 0 && !(await page.locator("#vue-bilan").textContent()).includes("Rapport"), "plus de rapport oméga 6 / oméga 3");
  // Fiches : teneur exacte de la table pour 100 g.
  await onglet(page, "aliments");
  const fiche = async (id, cle) => {
    await toucher(page.locator(`.al-info[data-id="${id}"]`));
    const t = net(await page.locator(`#feuille .fiche-ligne[data-cle="${cle}"] .fiche-100`).evaluate((el) => el.firstChild.textContent));
    await fermer(page);
    return t;
  };
  const f = async (id, cle, attendu, msg) => {
    const t = await fiche(id, cle);
    verif(t === attendu, msg, t);
  };
  await f("oeuf", "fer", "1,72 mg", "fiche œuf : fer « 1,72 mg » (brut de la table)");
  await f("oeuf", "epa", "0,0042 g (4,2 mg)", "fiche œuf : EPA « 0,0042 g (4,2 mg) »");
  await f("pain_complet", "arachidonique", "traces (compté 0)", "fiche pain : recette sous le seuil, « traces (compté 0) »");
  await f("avocat", "epa", "< 0,01 g (compté 0)", "fiche avocat : EPA « < 0,01 g (compté 0) »");
  await f("avocat", "glucides", "traces (compté 0)", "fiche avocat : glucides « traces (compté 0) »");
  await f("echine_porc", "vitC", "traces (compté 0)", "fiche échine : vitamine C « traces (compté 0) »");
  await f("ratatouille", "sodium", "116 mg (étiquette : 0,29 g de sel ÷ 2,5)", "fiche ratatouille : sodium tiré du sel de l'étiquette");
  await f("ratatouille", "eau", "88 g", "fiche ratatouille : eau en grammes");
  // Aucun nom de clé technique, nombre à point décimal ni date à l'envers visibles (citations bibliographiques exclues : DOI, n° de tableau).
  const CLES = ["facteur_journee", "met_assis", "pct_ae", "par_kg", "par_mj", "kcal_par_g", "source_valeurs", "a_confirmer", "poids_unite_g", "masse_grasse_pct", "vitesse_kmh", "minutes_effort"];
  const problemes = [];
  const controler = async (ou) => {
    const t = await page.evaluate(() => {
      const c = document.body.cloneNode(true);
      c.querySelectorAll(".citation, script, style").forEach((e) => e.remove());
      return c.textContent;
    });
    for (const k of CLES) if (t.includes(k)) problemes.push(`${ou} : « ${k} »`);
    for (const m of t.replace(/BLS 4\.0/g, "").match(/\d\.\d+/g) || []) problemes.push(`${ou} : nombre à point « ${m} »`);
    for (const m of t.match(/\d{4}-\d\d-\d\d(?!\.)/g) || []) problemes.push(`${ou} : date « ${m} »`);
    if (/undefined|NaN|null|\[object/.test(t)) problemes.push(`${ou} : valeur technique affichée`);
  };
  for (const o of ["aliments", "journal", "bilan", "activite", "poids"]) {
    await onglet(page, o);
    await page.locator("details").evaluateAll((ds) => ds.forEach((d) => (d.open = true)));
    await controler(o);
  }
  await onglet(page, "aliments");
  for (const al of FOODS.aliments) {
    await toucher(page.locator(`.al-info[data-id="${al.id}"]`));
    await controler(`fiche ${al.id}`);
    await fermer(page);
  }
  // Nutriments retirés de la liste : aucune ligne, aucun nom visible dans le Bilan, l'en-tête et les fiches.
  const RETIRES = ["amidon", "agmi", "agpi", "cholesterol", "retinol", "betacarotene", "folatesNat", "acideFolique", "sel"];
  const NOMS_RETIRES = ["dont sucres", "amidon", "monoinsaturés", "polyinsaturés", "Cholestérol", "rétinol", "Bêta-carotène", "folates naturels", "acide folique", "Sel"];
  const vus = await page.evaluate(() => ({
    cles: [...document.querySelectorAll("[data-cle]")].map((e) => e.dataset.cle),
    noms: [...document.querySelectorAll("#entete, .nut-nom, .fiche-nom")].map((e) => e.textContent).join(" | "),
    lignes: document.querySelectorAll("#vue-bilan .ligne-nut[data-cle]").length,
  }));
  verif(!vus.cles.some((c) => RETIRES.includes(c)) && !NOMS_RETIRES.some((n) => vus.noms.includes(n)), "aucun nutriment retiré dans l'interface (en-tête, Bilan)", vus.cles.filter((c) => RETIRES.includes(c)).join());
  verif(vus.lignes === FOODS.nutriments.length - 1 && !vus.cles.includes("viande_rouge"), `Bilan du jour : ${FOODS.nutriments.length - 1} nutriments (la viande hors volaille n'est que dans la semaine)`, String(vus.lignes));
  await toucher(page.locator('.al-info[data-id="pain_complet"]'));
  const nomsFiche = await page.locator("#feuille .fiche-nom").allTextContents();
  verif(nomsFiche.length === FOODS.nutriments.filter((n) => n.groupe !== "aliments").length && !NOMS_RETIRES.some((n) => nomsFiche.join("|").includes(n)), "fiche : seulement les nutriments suivis");
  await fermer(page);
  verif(problemes.length === 0, `5 onglets et ${FOODS.aliments.length} fiches : aucune clé technique, aucun nombre à point décimal, aucune date à l'envers`, problemes.slice(0, 6).join(" ; "));
  verif(!(await page.locator("#vue-bilan").textContent()).includes("Pour éditer ce fichier"), "Bilan : le champ « format » de references.json n'est pas affiché");
  await ctx.close();
}

console.log("\n7h. Saisie au clavier (calories actives, poids), zoom bloqué");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  await onglet(page, "activite");
  // Valeurs valides : espace des milliers, virgule et point, puis rechargement.
  await saisir(page, "a-sante", "1 234");
  verif((await etatStocke(page)).activite.sante === 1234 && (await page.locator("#a-sante").inputValue()) === "1234", "« 1 234 » enregistré");
  await saisir(page, "a-sante", "512,5");
  verif((await page.locator("#a-sante").getAttribute("data-valeur")) === "512.5" && (await page.locator("#a-sante").inputValue()) === "512,5", "« 512,5 » enregistré");
  // Enregistrement à la perte du focus (sans Entrée) : on tape puis on touche ailleurs.
  await toucher(page.locator("#a-sante"));
  await page.locator("#a-sante").fill("498.5");
  await toucher(page.locator("#vue-activite h2").first());
  verif((await etatStocke(page)).activite.sante === 498.5, "« 498.5 » (point) enregistré à la perte du focus");
  await peser(page, "81.4");
  verif((await etatStocke(page)).pesees.at(-1).kg === 81.4, "poids « 81.4 » (point) enregistré");
  await peser(page, 81.6);
  verif((await etatStocke(page)).pesees.length === 1 && (await etatStocke(page)).pesees[0].kg === 81.6, "poids « 81,6 » (virgule) : remplace la pesée du jour");
  await page.reload();
  await page.locator(".aliment").first().waitFor({ state: "attached" });
  verif((await page.locator("#a-sante").inputValue()) === "498,5", "après rechargement : 498,5 dans le champ");
  verif((await page.locator("#p-brouillon").inputValue()) === "81,6", "après rechargement : poids prérempli 81,6");
  // Saisies invalides : message clair, rien d'enregistré, rien d'effacé.
  const avant = JSON.stringify(await etatStocke(page));
  await onglet(page, "activite");
  for (const [id, texte, motif] of [["a-sante", "abc", "nombre"], ["a-sante", "10001", "entre 0 et 10 000"], ["a-sante", "-5", "nombre"], ["a-sante", "", "nombre"]]) {
    await saisir(page, id, texte);
    const msg = await lu(page.locator(`#${id}-err`));
    verif((await page.locator(`#${id}-err`).isVisible()) && msg.toLowerCase().includes(motif) && (await page.locator(`#${id}`).inputValue()) === texte, `« ${texte} » refusé : message « ${msg} », texte gardé`);
  }
  verif(JSON.stringify(await etatStocke(page)) === avant, "saisies invalides : rien n'est enregistré");
  await saisir(page, "a-sante", "500");
  verif(await page.locator("#a-sante-err").isHidden(), "valeur corrigée : le message disparaît");
  await onglet(page, "poids");
  const champPoids = page.locator("#p-brouillon");
  await toucher(champPoids);
  await champPoids.fill("25");
  await toucher(page.locator('[data-act="enregistrer-poids"]'));
  verif((await page.locator("#p-brouillon-err").textContent()).includes("entre 30 et 300") && (await etatStocke(page)).pesees[0].kg === 81.6, "poids 25 kg refusé : message, pesée inchangée");
  // Police des champs ≥ 16 px (sinon iOS zoome en ouvrant le clavier).
  const polices = await page.locator("input").evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
  verif(polices.length === 3 + FOODS.aliments.length && polices.every((t) => t >= 16), `police des ${polices.length} champs (recherche, calories actives, poids et grammes de chaque aliment) ≥ 16 px`);
  // Zoom bloqué, à la demande de Clément : viewport, touch-action et geste de Safari.
  const touch = await page.evaluate(() => ({
    html: getComputedStyle(document.documentElement).touchAction,
    // « auto », « manipulation » ou « pinch-zoom » laisseraient zoomer ; la courbe garde son propre réglage (pan-y).
    zoomables: [...document.querySelectorAll("button, input, summary, [role=button]")].filter((e) => !/^(none|pan-x pan-y|pan-x|pan-y)$/.test(getComputedStyle(e).touchAction)).length,
    total: document.querySelectorAll("button").length,
    viewport: document.querySelector('meta[name="viewport"]').content,
    geste: !document.dispatchEvent(new Event("gesturestart", { cancelable: true, bubbles: true })),
  }));
  verif(touch.html === "pan-x pan-y" && touch.zoomables === 0 && touch.total > 100, `touch-action sans zoom sur html et les ${touch.total} boutons`, JSON.stringify(touch));
  verif(touch.viewport.includes("user-scalable=no") && touch.viewport.includes("maximum-scale=1") && touch.geste, "zoom bloqué dans le viewport et geste de Safari annulé", JSON.stringify(touch));
  const cdp = await ctx.newCDPSession(page);
  const echelle = () => page.evaluate(() => visualViewport.scale);
  for (const o of ["aliments", "bilan"]) {
    await onglet(page, o);
    await cdp.send("Input.synthesizePinchGesture", { x: 195, y: 420, scaleFactor: 2.5, relativeSpeed: 800 });
    await page.locator(`#vue-${o}`).tap({ position: { x: 200, y: 300 } });
    verif((await echelle()) === 1, `pincer à deux doigts (${o}) : la page ne grossit pas`, String(await echelle()));
  }
  await ctx.close();
}

console.log("\n8. Captures (390 × 844, plein écran, clair et sombre)");
for (const theme of ["clair", "sombre"]) {
  const { ctx, page } = await nouveauContexte({ colorScheme: theme === "clair" ? "light" : "dark" });
  await page.clock.install({ time: new Date(2026, 9, 5, 8, 0, 0) });
  await ouvrir(page);
  for (const [m, j, kg] of [[9, 5, 81.6], [9, 12, 81.1], [9, 19, 80.9], [9, 26, 80.3], [10, 2, 79.7]]) { // une pesée par semaine, le lundi
    await page.clock.setSystemTime(new Date(2026, m, j, 8, 0, 0));
    await peser(page, kg);
  }
  await page.clock.setSystemTime(new Date(2026, 10, 5, 12, 30, 0));
  await onglet(page, "aliments");
  await ajouter(page, "oeuf", 2);
  await ajouter(page, "pain_complet", 2);
  await ajouter(page, "avocat", 0.5);
  await ajouter(page, "filet_poulet", 200);
  await ajouter(page, "riz_complet", 100);
  await ajouter(page, "kiwi_vert", 2);
  await onglet(page, "activite");
  await saisir(page, "a-sante", "512");
  for (const id of ["developpe_couche", "developpe_incline_smith", "pec_fly", "elevation_poulie"]) await toucher(page.locator(`[data-act="exercice"][data-id="${id}"]`));
  await page.clock.runFor(10000); // le dernier toast disparaît
  const capture = async (nom) => {
    // L'horloge simulée fige les animations : on retire le reflet d'ajout encore affiché.
    await page.evaluate(() => document.querySelectorAll(".flash").forEach((b) => b.classList.remove("flash")));
    await page.screenshot({ path: join(captures, `${theme}-${nom}.png`) });
  };
  await onglet(page, "aliments");
  await toucher(page.locator('.aliment[data-id="filet_poulet"] .al-nom'));
  await page.locator('.categorie[data-cat="Viandes et poissons"]').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, -40));
  await capture("aliments");
  for (const o of ["journal", "bilan", "activite", "poids"]) {
    await onglet(page, o);
    if (o === "activite") await page.locator("#salle-total").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 200)); // carte Salle, exercices cochés
    await capture(o);
    if (o === "bilan") {
      // Deuxième vue du Bilan : les nutriments avec leurs barres.
      await page.locator("#vue-bilan .carte").nth(1).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 120));
      await capture("bilan-nutriments");
    }
  }
  await onglet(page, "aliments");
  await toucher(page.locator('.al-info[data-id="oeuf"]'));
  await capture("fiche");
  await fermer(page);
  await onglet(page, "journal");
  await toucher(page.locator('[data-act="raz"]'));
  await capture("confirmation");
  await ctx.close();
}
verif(true, "captures écrites dans outils/captures/");

console.log("\n9. Bilan de la semaine et export");
// Semaine du lundi 2 au dimanche 8 novembre 2026, remplie jour après jour, appli ouverte (passages de minuit).
// Œuf dur 50 g = 67 kcal et 6,75 g de protéines. 80 kg, 15 % : journée sédentaire = 1838,8 × 35/24 = 2681,5833 kcal.
async function construireSemaine(page) {
  await page.clock.install({ time: new Date(2026, 10, 2, 8, 0, 0) });
  await ouvrir(page);
  await peser(page, 80);
  await onglet(page, "aliments");
  await ajouter(page, "oeuf", 2); // lundi : 134 kcal
  const lendemain = async (j) => {
    await page.clock.setSystemTime(new Date(2026, 10, j, 8, 0, 0));
    await page.clock.runFor(31000); // la minuterie de 30 s voit le changement de jour
  };
  await lendemain(3); // mardi : rien (non rempli)
  await lendemain(4); // mercredi : 4 œufs, 184 kcal actives
  await onglet(page, "aliments");
  await ajouter(page, "oeuf", 4);
  await onglet(page, "activite");
  await saisir(page, "a-sante", "184");
  for (const id of ["leg_extension", "leg_curl", "adducteurs"]) await toucher(page.locator(`[data-act="exercice"][data-id="${id}"]`)); // 10 séries
  await lendemain(5); // jeudi (aujourd'hui) : pesée 79,5 kg, 1 œuf
  await peser(page, 79.5);
  await onglet(page, "aliments");
  await ajouter(page, "oeuf", 1);
  await page.clock.runFor(10000);
  await onglet(page, "bilan");
  await toucher(page.locator('[data-act="bilan-vue"][data-vue="semaine"]'));
}
{
  const { ctx, page } = await nouveauContexte();
  // Pas de menu de partage dans ce navigateur de test : l'export passe par le téléchargement.
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, "canShare", { value: undefined, configurable: true }));
  await construireSemaine(page);
  const jours = await page.locator(".semaine .sj").evaluateAll((els) => els.map((e) => ({ date: e.dataset.date, etat: e.dataset.etat, solde: e.dataset.solde ? Number(e.dataset.solde) : null })));
  verif(jours.length === 7 && jours.map((j) => j.etat).join() === "rempli,non rempli,rempli,en cours,à venir,à venir,à venir", "7 lignes : lundi rempli, mardi non rempli, mercredi rempli, jeudi en cours, 3 à venir", jours.map((j) => j.etat).join());
  // Lundi : 134 − 2681,5833 = −2547,5833 ; mercredi : 268 − (2681,5833 + 184 + 10 séries × 9,6 = 96) = −2693,5833 ;
  // jeudi : 67 − 1829,62 × 35/24 (79,5 kg) = 67 − 2668,1958 = −2601,1958.
  verif(proche(jours[0].solde, -2547.5833333333333) && proche(jours[2].solde, -2693.5833333333333) && proche(jours[3].solde, -2601.195833333333), "soldes du lundi, du mercredi et du jeudi");
  verif((await page.locator('.sj[data-date="2026-11-02"] .sj-solde.deficit').textContent()) === "−2 548", "lundi : « −2 548 » en vert (déficit)");
  // Jours terminés (lundi, mercredi) : 402 − (2681,5833 + 2961,5833 = 5643,1667) = −5241,1667 ; moyenne −2620,58 ; protéines 40,5 / 2 = 20,25 g.
  // Avec aujourd'hui (jeudi, en cours) : 469 − 8311,3625 = −7842,3625.
  const verdict = page.locator(".verdict");
  verif(proche(Number(await verdict.getAttribute("data-solde")), -5241.166666666667) && (await verdict.getAttribute("data-jours")) === "2", "solde des jours terminés −5241,17 sur 2 jours");
  verif(proche(Number(await page.locator(".verdict-avec").getAttribute("data-solde")), -7842.3625) && (await lu(page.locator(".verdict-avec"))) === "Avec aujourd'hui (en cours) : déficit de 7 842 kcal (3 jours)", "seconde ligne avec aujourd'hui : −7842,36 sur 3 jours");
  verif((await lu(verdict.locator(".verdict-texte"))) === net("Déficit de 5 241 kcal sur la semaine (2 jours remplis)"), "verdict des jours terminés « Déficit de 5 241 kcal sur la semaine (2 jours remplis) »");
  const suite = await lu(verdict);
  verif(suite.includes("−2 621 kcal par jour") && suite.includes("20,3 g par jour") && suite.includes("Poids de début : 80,0 kg (lun. 02/11). Résultat à la pesée de lundi prochain (09/11)."), "moyenne par jour, protéines et poids (résultat attendu lundi prochain)", suite);
  verif((await page.locator("#vue-bilan .aide").allTextContents()).some((x) => x.includes("La dépense est une estimation")) && (await page.locator(".dimanche").count()) === 0, "phrase sur l'estimation ; pas de rappel du dimanche un jeudi");
  verif(await page.locator('[data-act="semaine"][data-d="7"]').isDisabled(), "pas de semaine après la semaine en cours");
  await page.locator(".verdict").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().bottom + window.scrollY - window.innerHeight + 80)); // verdict visible
  await page.screenshot({ path: join(captures, "clair-semaine.png") });
  // Repères santé : moyenne des jours terminés (lundi 2 œufs, mercredi 4 → 3 œufs = 150 g par jour).
  const reperes = page.locator("#reperes");
  const moyenne = async (cle) => Number(await page.locator(`#vue-bilan .ligne-nut[data-cle="${cle}"]`).getAttribute("data-total"));
  verif((await moyenne("energie")) === 201 && proche(await moyenne("vitB8"), 23.4) && proche(await moyenne("fer"), 2.58), "moyenne par jour : 201 kcal, 23,4 µg de biotine, 2,58 mg de fer (ni aujourd'hui, ni les jours vides)");
  verif((await page.locator("#vue-bilan .ligne-nut").count()) === FOODS.nutriments.length && (await page.locator('#vue-bilan .ligne-nut[data-cle="viande_rouge"]').count()) === 1, `semaine : les ${FOODS.nutriments.length} moyennes, viande hors volaille comprise`);
  // Le résumé compte exactement les états des lignes du dessous.
  const etats = await page.locator("#vue-bilan .ligne-nut").evaluateAll((l) => l.filter((x) => x.dataset.etat).map((x) => [x.dataset.cle, x.dataset.etat]));
  const cles = async (classe) => (await reperes.locator(`.${classe} button`).evaluateAll((b) => b.map((x) => x.dataset.cle))).sort().join();
  const de = (e) => etats.filter((x) => x[1] === e).map((x) => x[0]).sort().join();
  verif((await reperes.getAttribute("data-total")) === String(etats.length) && (await reperes.getAttribute("data-bons")) === String(etats.filter((x) => x[1] === "ok").length) && (await cles("a-remonter")) === de("sous") && (await cles("a-baisser")) === de("depasse"), `résumé : ${await reperes.getAttribute("data-bons")} repères atteints sur ${etats.length}, listes identiques au détail`);
  verif((await lu(reperes)).includes("Moyenne par jour, sur 2 jours.") && (await lu(reperes)).includes("L'appli juge ton assiette, pas ta santé"), "résumé : nombre de jours et limite de l'appli");
  const pcts = (await reperes.locator(".a-remonter b").allTextContents()).map((x) => parseInt(x, 10));
  verif(pcts.length > 5 && pcts.every((x, i) => !i || x >= pcts[i - 1]), "à remonter : du plus loin du but au plus proche");
  await toucher(reperes.locator('.a-remonter button[data-cle="vitC"]'));
  verif((await page.locator("#feuille h2").textContent()) === "Vitamine C" && (await lu(page.locator("#feuille .explication-jour"))).startsWith("Moyenne par jour cette semaine"), "toucher un repère ouvre son explication, avec la moyenne de la semaine");
  await fermer(page);
  // Navigation entre semaines.
  await toucher(page.locator('[data-act="semaine"][data-d="-7"]'));
  verif((await page.locator(".semaine-titre").textContent()) === "Du 26 octobre au 1 novembre" && (await page.locator('.sj[data-etat="non rempli"]').count()) === 7, "semaine précédente : 7 jours non remplis");
  verif((await page.locator(".verdict-texte").textContent()).startsWith("Aucun jour terminé"), "semaine précédente : pas de verdict chiffré");
  verif((await lu(reperes)).includes("dès qu'un jour de la semaine est terminé et rempli") && (await page.locator("#vue-bilan .ligne-nut").count()) === 0, "semaine vide : pas de repères, une phrase l'explique");
  await toucher(page.locator('[data-act="semaine"][data-d="7"]'));
  verif((await page.locator(".semaine-titre").textContent()) === "Du 2 au 8 novembre", "retour à la semaine en cours");
  // Le jour reste accessible.
  await toucher(page.locator('[data-act="bilan-vue"][data-vue="jour"]'));
  verif((await page.locator('#vue-bilan .ligne-nut[data-cle="energie"]').getAttribute("data-total")) === "67", "« Jour » : bilan du jour (1 œuf = 67 kcal)");
  await toucher(page.locator('[data-act="bilan-vue"][data-vue="semaine"]'));

  // Export : téléchargement d'un CSV pour Excel.
  const [dl] = await Promise.all([page.waitForEvent("download"), toucher(page.locator('[data-act="exporter"]'))]);
  verif(dl.suggestedFilename() === "bilan-semaine-2026-11-02.csv", "fichier « bilan-semaine-2026-11-02.csv »", dl.suggestedFilename());
  const octets = readFileSync(await dl.path());
  verif(octets[0] === 0xef && octets[1] === 0xbb && octets[2] === 0xbf, "UTF-8 avec BOM");
  const lignes = octets.toString("utf8").slice(1).split("\r\n");
  verif(lignes.length === 22 && lignes[6].split(";").length === 13, "21 lignes, 13 colonnes séparées par « ; »");
  verif(lignes[10].startsWith("2026-11-05;jeudi;en cours;67;"), "aujourd'hui « en cours » dans le fichier", lignes[10]);
  verif(lignes[7] === "2026-11-02;lundi;rempli;134;2682;-2548;13,5;0,5;8,6;0;;non;80,0", "ligne du lundi", lignes[7]);
  verif(lignes[9].startsWith("2026-11-04;mercredi;rempli;268;2962;-2694;27,0;") && lignes[9].includes(";184;Leg extension, Leg curl, Adducteurs (10 séries);"), "ligne du mercredi (184 kcal actives, exercices cochés)", lignes[9]);
  verif(lignes[15] === "Total (jours terminés comptés);;2 jours;402;5643;-5241" && lignes[16] === "Total avec aujourd'hui (en cours);;3 jours;469;8311;-7842", "les deux totaux", lignes[15] + " | " + lignes[16]);
  verif(lignes[19] === "Verdict;Déficit de 5 241 kcal sur la semaine (2 jours remplis)" && lignes[20] === "Verdict avec aujourd'hui;Avec aujourd'hui (en cours) : déficit de 7 842 kcal (3 jours)", "les deux verdicts dans le fichier", lignes[19] + " | " + lignes[20]);

  // iPhone : menu de partage quand il accepte le fichier ; annulation sans erreur ni téléchargement.
  await page.evaluate(() => {
    navigator.canShare = () => true;
    navigator.share = async ({ files }) => {
      const octets = new Uint8Array(await files[0].arrayBuffer()); // text() retirerait le BOM
      window.partage = { nom: files[0].name, bom: [...octets.slice(0, 3)].join(), debut: new TextDecoder("utf-8", { ignoreBOM: true }).decode(octets).slice(1, 20) };
    };
  });
  let telechargements = 0;
  page.on("download", () => telechargements++);
  await toucher(page.locator('[data-act="exporter"]'));
  await page.waitForFunction(() => window.partage);
  const partage = await page.evaluate(() => window.partage);
  verif(partage.nom === "bilan-semaine-2026-11-02.csv" && partage.bom === "239,187,191" && partage.debut.startsWith("Bilan de la semaine"), "partage : fichier transmis au menu de partage", JSON.stringify(partage));
  await page.evaluate(() => {
    navigator.share = async () => {
      throw new DOMException("annulé", "AbortError");
    };
  });
  await toucher(page.locator('[data-act="exporter"]'));
  await page.clock.runFor(1000);
  verif(telechargements === 0, "partage annulé : ni erreur ni téléchargement");

  // Le dimanche : rappel discret.
  await page.clock.setSystemTime(new Date(2026, 10, 8, 10, 0, 0));
  await page.clock.runFor(31000);
  verif((await page.locator(".dimanche").textContent()).includes("exporte ton bilan"), "dimanche : « C'est dimanche : exporte ton bilan de la semaine. »");

  // Lundi 09/11 : rappel de pesée, puis pesée de 79,4 kg ; la semaine du 02/11 montre alors son résultat.
  verif(await page.locator("#rappel-aliments").isHidden(), "dimanche : pas de rappel de pesée");
  await page.clock.setSystemTime(new Date(2026, 10, 9, 7, 30, 0));
  await page.clock.runFor(31000);
  await onglet(page, "aliments");
  const rappel = page.locator("#rappel-aliments");
  verif(await rappel.isVisible() && (await rappel.textContent()) === "Lundi : pense à te peser ce matin.", "lundi sans pesée : rappel en haut des Aliments");
  await toucher(rappel);
  verif((await page.locator('.onglets [aria-current="page"]').getAttribute("data-onglet")) === "poids" && (await page.locator("#rappel-poids").isVisible()), "toucher le rappel → onglet Poids (rappel aussi en haut)");
  await peser(page, 79.4);
  verif(await page.locator("#rappel-poids").isHidden(), "pesée enregistrée : le rappel disparaît (Poids)");
  await onglet(page, "aliments");
  verif(await page.locator("#rappel-aliments").isHidden(), "pesée enregistrée : le rappel disparaît (Aliments)");
  await onglet(page, "bilan");
  verif((await lu(page.locator(".evolution-poids"))) === "Poids de début : 79,4 kg (lun. 09/11). Résultat à la pesée de lundi prochain (16/11).", "semaine du 09/11 : résultat attendu à la pesée du 16/11");
  await toucher(page.locator('[data-act="semaine"][data-d="-7"]'));
  verif((await lu(page.locator(".evolution-poids"))) === "Poids : 80,0 kg (lun. 02/11) → 79,4 kg (lun. 09/11), soit −0,6 kg", "semaine du 02/11 : 80,0 → 79,4 kg, soit −0,6 kg");
  // Mercredi 04/11 (pas de pesée ce jour-là) : dépense avec la pesée du lundi 02/11 = 80 kg → 2681,5833 + 184 + 96.
  verif(proche(Number(await page.locator('.sj[data-date="2026-11-04"]').getAttribute("data-solde")), 268 - 2961.5833333333333), "mercredi : dépense calculée avec la pesée du lundi");
  await ctx.close();
}
{
  const { ctx, page } = await nouveauContexte({ colorScheme: "dark" });
  await construireSemaine(page);
  await page.locator(".verdict").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().bottom + window.scrollY - window.innerHeight + 80));
  await page.screenshot({ path: join(captures, "sombre-semaine.png") });
  await ctx.close();
}

console.log("\n10. Explications des nutriments (Bilan, vue Jour)");
{
  const EX = JSON.parse(readFileSync(join(racine, "donnees", "explications.json"), "utf8"));
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  await ajouter(page, "echine_porc", 200);
  await ajouter(page, "orange", 1);
  await ajouter(page, "oeuf", 2);
  await onglet(page, "bilan");
  // Sans pesée : la ligne du jour de la feuille montre « — » pour une référence qui dépend du poids.
  await toucher(page.locator('#vue-bilan .nut-zone[data-cle="proteines"]'));
  verif((await page.locator("#feuille .explication-jour .nut-ref").first().textContent()).includes("—"), "sans pesée : référence « — » dans la feuille, comme dans le Bilan");
  await fermer(page);
  await peser(page, 80);
  await onglet(page, "bilan");
  verif((await page.locator('#vue-bilan [aria-label="Explication : Potassium"][role="button"]').count()) === 1, "ligne du potassium : role=button, libellé « Explication : Potassium »");
  const cles = FOODS.nutriments.filter((n) => !n.semaine).map((n) => n.cle);
  const erreurs = [];
  for (const cle of cles) {
    const ex = EX.nutriments[cle];
    await toucher(page.locator(`#vue-bilan .nut-zone[data-cle="${cle}"]`));
    const f = page.locator("#feuille");
    if (!(await f.isVisible())) {
      erreurs.push(`${cle} : feuille fermée`);
      continue;
    }
    const r = await page.evaluate((cle) => {
      const f = document.querySelector("#feuille");
      return {
        titre: f.querySelector("h2").textContent,
        nomBilan: document.querySelector(`#vue-bilan .ligne-nut[data-cle="${cle}"] .nut-nom`).textContent,
        jour: f.querySelector(".explication-jour .nut-zone").textContent,
        jourBilan: document.querySelector(`#vue-bilan .ligne-nut[data-cle="${cle}"] .nut-zone`).textContent,
        sections: [...f.querySelectorAll(".explication")].map((s) => [s.dataset.section, s.querySelector("h3").textContent, s.querySelector("p").textContent]),
        sources: [...f.querySelectorAll(".explication-sources li")].map((l) => l.textContent),
        avertissement: f.querySelector(".avertissement").textContent,
      };
    }, cle);
    const ordre = ["role:À quoi ça sert", "sante:Est-ce bon d'en manger ?", "fourchette:Ce qui est conseillé", "trop_peu:Si tu en manges trop peu", "trop:Si tu en manges trop"];
    if (r.titre !== r.nomBilan) erreurs.push(`${cle} : titre ${r.titre}`);
    if (r.jour !== r.jourBilan) erreurs.push(`${cle} : ligne du jour différente du Bilan`);
    if (r.sections.map(([k, t]) => `${k}:${t}`).join("|") !== ordre.join("|")) erreurs.push(`${cle} : sections ${r.sections.map(([k]) => k)}`);
    if (r.sections.some(([k, , p]) => !p.trim() || net(p) !== net(ex[k]))) erreurs.push(`${cle} : texte vide ou différent du fichier`);
    if (r.sources.length !== ex.sources.length || !ex.sources.every((k, i) => net(r.sources[i]).includes(net(EX.sources[k].titre)) && r.sources[i].includes(EX.sources[k].url))) erreurs.push(`${cle} : sources`);
    if (r.avertissement !== EX.avertissement) erreurs.push(`${cle} : avertissement`);
    await fermer(page);
    if (!(await f.isHidden())) erreurs.push(`${cle} : la feuille ne se ferme pas`);
  }
  verif(erreurs.length === 0, `${cles.length} lignes : feuille ouverte, ligne du jour identique au Bilan, 5 sections dans l'ordre, sources, avertissement, fermeture`, erreurs.slice(0, 5).join(" ; "));
  // Clavier : Entrée sur une ligne ouvre aussi l'explication.
  await page.locator('#vue-bilan .nut-zone[data-cle="fer"]').focus();
  await page.keyboard.press("Enter");
  verif((await page.locator("#feuille h2").textContent()) === "Fer", "Entrée sur la ligne du fer ouvre son explication");
  await fermer(page);
  await toucher(page.locator('#vue-bilan .nut-zone[data-cle="potassium"]'));
  await page.screenshot({ path: join(captures, "clair-explication.png") });
  await ctx.close();
}
{
  const { ctx, page } = await nouveauContexte({ colorScheme: "dark" });
  await ouvrir(page);
  await peser(page, 80);
  await onglet(page, "aliments");
  await ajouter(page, "banane", 2);
  await ajouter(page, "pomme_de_terre", 300);
  await page.waitForTimeout(5500); // le toast d'ajout disparaît
  await onglet(page, "bilan");
  await toucher(page.locator('#vue-bilan .nut-zone[data-cle="potassium"]'));
  await page.screenshot({ path: join(captures, "sombre-explication.png") });
  await ctx.close();
}

console.log("\n11. Ajout en grammes (boutons et clavier)");
{
  const al = (id) => FOODS.aliments.find((a) => a.id === id);
  const kcal = (id, g) => (g * al(id).part_comestible * al(id).valeurs.energie.v) / 100;
  const { ctx, page } = await nouveauContexte();
  // Lundi 16/11, 23:40 : l'entrée en grammes partira dans l'archive de minuit.
  await page.clock.install({ time: new Date(2026, 10, 16, 23, 40, 0) });
  await ouvrir(page);
  await peser(page, 80);
  await onglet(page, "aliments");
  const banane = page.locator('.aliment[data-id="banane"]');
  await toucher(banane.locator(".al-nom"));
  // Onglets « Pièces | Grammes » : Pièces par défaut.
  verif((await banane.locator(".q-pieces").isVisible()) && (await banane.locator(".q-grammes").isHidden()) && (await banane.locator('[data-mode="pieces"]').getAttribute("aria-pressed")) === "true", "banane : onglet « Pièces » par défaut");
  await toucher(banane.locator('[data-act="mode-q"][data-mode="grammes"]'));
  verif((await banane.locator(".q-pieces").isHidden()) && (await banane.locator(".q-grammes .q").count()) === 6 && (await banane.locator('[data-mode="grammes"]').getAttribute("aria-pressed")) === "true", "onglet « Grammes » : 6 boutons (50 à 300 g) et le champ");
  verif((await page.locator('.aliment[data-id="cote_porc"] [data-act="mode-q"]').count()) === 0 && (await page.locator('.aliment[data-id="cote_porc"] .q-ajust').count()) === 1 && (await page.locator("#g-cote_porc").count()) === 1, "côte de porc (en grammes) : pas d'onglets, « +25 g » gardé, champ ajouté");
  const champ = page.locator("#g-banane");
  verif(parseFloat(await champ.evaluate((e) => getComputedStyle(e).fontSize)) >= 16 && (await champ.getAttribute("inputmode")) === "decimal", "champ : inputmode decimal, police ≥ 16 px");
  // Saisie valide avec virgule + bouton « Ajouter ».
  await toucher(champ);
  await champ.fill("150,5");
  await toucher(banane.locator('[data-act="ajouter-g"]'));
  verif((await lu(page.locator("#toast.visible"))).includes("Ajouté : 150,5 g de Banane"), "toast « Ajouté : 150,5 g de Banane »");
  verif(Number(await page.locator("#e-kcal").getAttribute("data-total")) === kcal("banane", 150.5), "150,5 g × part × kcal / 100 dans l'en-tête");
  verif((await champ.inputValue()) === "" && (await banane.locator(".q-grammes").isVisible()), "champ vidé, panneau resté ouvert sur « Grammes »");
  await annulerToast(page);
  verif((await page.locator("#e-kcal").getAttribute("data-total")) === "0", "« Annuler » retire l'ajout en grammes");
  // Saisie valide avec point + touche Entrée.
  await toucher(champ);
  await champ.fill("150.0");
  await champ.press("Enter");
  const entree = (await etatStocke(page)).journal.at(-1);
  verif(entree.alimentId === "banane" && entree.quantite === 150 && entree.unite === "g", "Entrée : 150 g de banane enregistrés avec unite « g »");
  // Saisies invalides : message, texte gardé, rien d'ajouté.
  for (const t of ["0", "abc", "6000", "-20"]) {
    await toucher(champ);
    await champ.fill(t);
    await champ.press("Enter");
    verif((await page.locator("#g-banane-err").isVisible()) && (await champ.inputValue()) === t && (await etatStocke(page)).journal.length === 1, `« ${t} » refusé : message « ${await page.locator("#g-banane-err").textContent()} », rien d'ajouté`);
  }
  // Pas d'ajout à la perte du focus.
  await toucher(champ);
  await champ.fill("80");
  await toucher(page.locator(".cat-tete").first());
  verif((await etatStocke(page)).journal.length === 1, "perte du focus : aucun ajout");
  // Bouton de grammes d'un aliment en pièces : œuf, onglet Grammes, 100 g (pas 100 œufs).
  const oeuf = page.locator('.aliment[data-id="oeuf"]');
  await toucher(oeuf.locator(".al-nom"));
  await toucher(oeuf.locator('[data-act="mode-q"][data-mode="grammes"]'));
  await toucher(oeuf.locator('.q[data-unite="g"][data-q="100"]'));
  // Viande en grammes : 180 g de côte de porc pesée avec l'os → 180 × 0,66 × 164 / 100 = 194,832 kcal.
  const porc = page.locator('.aliment[data-id="cote_porc"]');
  await toucher(porc.locator(".al-nom"));
  await toucher(page.locator("#g-cote_porc"));
  await page.locator("#g-cote_porc").fill("180");
  await page.locator("#g-cote_porc").press("Enter");
  const j = (await etatStocke(page)).journal;
  verif(j.length === 3 && j[1].unite === "g" && j[1].quantite === 100 && j[2].alimentId === "cote_porc" && j[2].quantite === 180 && !("unite" in j[2]), "journal : 100 g d'œuf (unite g) et 180 g de côte (aliment déjà en grammes)");
  // Total : banane 150 g + œuf 100 g (134) + côte 180 g (194,832).
  const attendu = kcal("banane", 150) + 134 + 194.832;
  verif(proche(Number(await page.locator("#e-kcal").getAttribute("data-total")), attendu), "total : banane 150 g + œuf 100 g + côte 180 g");
  await onglet(page, "journal");
  verif((await page.locator(".j-ligne .j-q").allTextContents()).map(net).join("|") === "180 g|100 g|150 g", "journal : quantités « 180 g », « 100 g », « 150 g »");
  // Suppression puis annulation d'une entrée en grammes.
  await toucher(page.locator(".j-ligne", { hasText: "Œuf dur" }).locator('[data-act="supprimer"]'));
  verif((await lu(page.locator("#toast.visible"))).includes("Supprimé : 100 g de Œuf dur"), "suppression : « 100 g de Œuf dur »");
  await annulerToast(page);
  verif((await etatStocke(page)).journal.length === 3, "suppression annulée");
  // Persistance.
  await page.reload();
  await page.locator(".aliment").first().waitFor({ state: "attached" });
  verif(proche(Number(await page.locator("#e-kcal").getAttribute("data-total")), attendu) && (await etatStocke(page)).journal[1].unite === "g", "après rechargement : entrées en grammes conservées, même total");
  // Minuit : l'archive garde l'unité.
  await page.clock.runFor(25 * 60 * 1000);
  const h = await histoStocke(page);
  verif(h.length === 1 && h[0].jour === "2026-11-16" && h[0].journal.filter((e) => e.unite === "g").length === 2, "minuit : l'archive garde les entrées en grammes");
  // Vue Semaine et CSV : lundi 16/11 = banane 150 g + œuf 100 g + côte 180 g.
  await onglet(page, "bilan");
  await toucher(page.locator('[data-act="bilan-vue"][data-vue="semaine"]'));
  verif(proche(Number(await page.locator('.sj[data-date="2026-11-16"]').getAttribute("data-solde")), attendu - 2681.5833333333333), "semaine : solde du lundi avec les entrées en grammes");
  await page.evaluate(() => Object.defineProperty(Navigator.prototype, "canShare", { value: undefined, configurable: true }));
  const [dl] = await Promise.all([page.waitForEvent("download"), toucher(page.locator('[data-act="exporter"]'))]);
  const ligne = readFileSync(await dl.path(), "utf8").split("\r\n").find((l) => l.startsWith("2026-11-16;"));
  verif(ligne.startsWith(`2026-11-16;lundi;rempli;${Math.round(attendu)};`), "CSV : kcal du lundi avec les entrées en grammes", ligne);
  await ctx.close();
}

for (const theme of ["clair", "sombre"]) {
  const { ctx, page } = await nouveauContexte({ colorScheme: theme === "clair" ? "light" : "dark" });
  await ouvrir(page);
  const cadrer = (id) => page.locator(`.aliment[data-id="${id}"]`).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 130));
  const banane = page.locator('.aliment[data-id="banane"]');
  await toucher(banane.locator(".al-nom"));
  await toucher(banane.locator('[data-act="mode-q"][data-mode="grammes"]'));
  await page.locator("#g-banane").fill("135");
  await cadrer("banane");
  await page.screenshot({ path: join(captures, `${theme}-grammes.png`) });
  await toucher(page.locator('.aliment[data-id="cote_porc"] .al-nom'));
  await cadrer("cote_porc");
  await page.screenshot({ path: join(captures, `${theme}-grammes-viande.png`) });
  await ctx.close();
}

console.log("\n12. Audit : tomates, références sur l'énergie mangée, cuisson, facteur, étiquettes, aliment supprimé");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  await peser(page, 80);
  await onglet(page, "bilan");
  // Rien mangé : références en % de l'énergie « — (rien mangé pour l'instant) » ; l'énergie garde la dépense comme repère.
  verif((await page.locator('#vue-bilan .ligne-nut[data-cle="glucides"] .nut-ref').textContent()).includes("rien mangé pour l'instant") && (await page.locator('#vue-bilan .ligne-nut[data-cle="vitB1"] .nut-ref').textContent()).includes("rien mangé"), "rien mangé : glucides et B1 « — (rien mangé pour l'instant) »");
  await onglet(page, "aliments");
  await ajouter(page, "oeuf", 2);
  await onglet(page, "bilan");
  // 2 œufs = 134 kcal mangées. Glucides 40-55 % : 134 × 0,40 / 4 = 13,4 g à 134 × 0,55 / 4 = 18,425 g ;
  // glucides mangés 0,52 g (100 g × 0,52 / 100) → 0,52 / 13,4 = 3,88 % du minimum, « sous ».
  const gl = page.locator('#vue-bilan .ligne-nut[data-cle="glucides"]');
  verif((await gl.locator(".nut-ref").textContent()).includes("Fourchette : 13,4 à 18,4 g") && proche(Number(await gl.getAttribute("data-pct")), (0.52 / 13.4) * 100) && (await gl.getAttribute("data-etat")) === "sous", "glucides : fourchette sur 134 kcal mangées (13,4 à 18,4 g), % du minimum");
  verif((await gl.locator(".repere").count()) === 2, "fourchette : repère du minimum et repère de la borne haute");
  // B1 : 0,1 mg/MJ × 134 × 0,004184 = 0,05607 mg.
  verif((await page.locator('#vue-bilan .ligne-nut[data-cle="vitB1"] .nut-ref').textContent()).includes("0,0561 mg"), "B1 : 0,1 mg par MJ des 134 kcal mangées = 0,0561 mg");
  // Énergie : « Dépense estimée : 2 682 kcal · solde −2 548 kcal », en vert (déficit), sans état.
  const en = page.locator('#vue-bilan .ligne-nut[data-cle="energie"]');
  verif((await en.locator(".nut-ref").textContent()).includes("Dépense estimée : 2 682 kcal · solde −2 548 kcal") && (await en.locator(".solde.deficit").count()) === 1 && (await en.getAttribute("data-etat")) === null, "énergie : dépense estimée et solde −2 548 kcal en vert");
  verif((await page.locator("#vue-bilan .sources").textContent()).includes("(Afssa 2007). Références du") && !(await page.locator("#vue-bilan .sources").textContent()).includes(".."), "profil sans point en double");

  // Tomates cerises : taille puis nombre.
  await onglet(page, "aliments");
  const to = page.locator('.aliment[data-id="tomates_cerises"]');
  await toucher(to.locator(".al-nom"));
  verif((await to.locator('[data-act="taille"]').allTextContents()).join("|") === "Petite|Moyenne" && (await to.locator('[data-taille="moyenne"][data-act="taille"]').getAttribute("aria-pressed")) === "true", "tomates : « Petite | Moyenne », moyenne par défaut");
  const avant = Number(await page.locator("#e-kcal").getAttribute("data-total"));
  await toucher(to.locator('.q[data-q="8"]:not([data-unite])'));
  // 8 moyennes = 136 g × 31,8 / 100 = 43,248 kcal.
  verif((await lu(page.locator("#toast.visible"))).includes("Ajouté : 8 tomates cerises (moyennes)") && proche(Number(await page.locator("#e-kcal").getAttribute("data-total")) - avant, 43.248), "8 tomates cerises moyennes : toast et + 43,248 kcal");
  await toucher(to.locator('[data-act="taille"][data-taille="petite"]'));
  await toucher(to.locator('.q[data-q="5"]:not([data-unite])'));
  // 5 petites = 40 g × 31,8 / 100 = 12,72 kcal.
  verif(proche(Number(await page.locator("#e-kcal").getAttribute("data-total")) - avant, 43.248 + 12.72) && (await etatStocke(page)).journal.at(-1).taille === "petite", "5 petites : + 12,72 kcal, taille « petite » dans le journal");
  await toucher(to.locator('[data-act="mode-q"][data-mode="grammes"]'));
  await toucher(to.locator('.q[data-unite="g"][data-q="100"]'));
  verif(proche(Number(await page.locator("#e-kcal").getAttribute("data-total")) - avant, 43.248 + 12.72 + 31.8) && (await etatStocke(page)).journal.at(-1).unite === "g", "onglet Grammes : 100 g = + 31,8 kcal");
  await toucher(to.locator('[data-act="mode-q"][data-mode="pieces"]'));
  await page.waitForTimeout(5500); // le toast disparaît avant la capture
  await to.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 130));
  await page.screenshot({ path: join(captures, "clair-tomates.png") });
  await onglet(page, "journal");
  verif((await page.locator(".j-q").allTextContents()).slice(0, 3).map(net).join("|") === "100 g|5 tomates cerises (petites)|8 tomates cerises (moyennes)", "journal : « 8 tomates cerises (moyennes) », « 5 tomates cerises (petites) », « 100 g »");

  // Fiches : cuisson, facteur des acides gras, étiquette non numérique, mélange.
  await onglet(page, "aliments");
  const fiche = async (id) => {
    await toucher(page.locator(`.al-info[data-id="${id}"]`));
    const t = await lu(page.locator("#feuille"));
    const vals = Object.fromEntries((await page.locator("#feuille .fiche-ligne").evaluateAll((l) => l.map((x) => [x.dataset.cle, x.querySelector(".fiche-100").firstChild.textContent]))).map(([c, x]) => [c, net(x)]));
    await fermer(page);
    return { t, vals };
  };
  const cu = await fiche("cuisse_poulet");
  verif(cu.t.includes("63 % du gras gardé") && cu.t.includes("05094"), "fiche cuisse : « Cuisson : 63 % du gras gardé… », source USDA");
  verif(/ \/ 100 g mangés.* \/ \d+ g pesés/s.test(cu.t), "fiche cuisse : teneur pour 100 g mangés, apport de la portion pesée avec l'os");
  const ta = await fiche("tartines_campagne");
  verif(ta.t.includes(" / 100 g") && !ta.t.includes("100 g mangés"), "fiche tartines : sans os, simplement « / 100 g »");
  verif(ta.t.includes("Oméga calculés sur la recette : 100 % de « Pain de campagne », 5,2 % de « Huile de colza ». C'est une estimation."), "fiche tartines : recette des oméga expliquée, facteur de 1 passé sous silence");
  const pc = await fiche("pain_complet");
  verif(pc.t.includes("62 % de « Farine de blé tendre ou froment T110 », le tout × 0,93, car l'étiquette donne 4,2 g de lipides contre 4,53 g. C'est une estimation."), "fiche pain complet : recette et facteur", pc.t.slice(pc.t.indexOf("Oméga calculés"), pc.t.indexOf("Oméga calculés") + 260));
  const pp = await fiche("petits_pois_carottes");
  verif(pp.t.includes("Acides gras de l'entrée Ciqual × 1,67, car l'étiquette donne 0,7 g de lipides contre 0,42 g") && pp.t.includes("même profil"), "fiche petits pois carottes : facteur expliqué");
  const hu = await fiche("huile_tournesol");
  verif(hu.vals.energie === "900 kcal (étiquette : 828 kcal pour 100 ml (100 ml = 92 g d'huile))" && hu.vals.lipides === "100,0 g (étiquette : 92 g pour 100 ml (100 ml = 92 g d'huile))", "fiche huile de tournesol : valeur pour 100 g puis « (étiquette : …) »", JSON.stringify([hu.vals.energie, hu.vals.lipides]));
  const ju = await fiche("jus_orange");
  verif(ju.vals.energie === "38 kcal (étiquette : 40 kcal pour 100 ml)", "fiche jus d'orange : « 38 kcal (étiquette : 40 kcal pour 100 ml) »", ju.vals.energie);
  const po = await fiche("poivrons");
  verif(po.t.includes("Entrées Ciqual") && po.t.includes("33,3 % de 20087 « Poivron rouge, cru »") && po.vals.vitC.startsWith("89,6 mg (moyenne : 1/3 × 121 (20087)"), "fiche poivrons : moyenne au tiers des trois entrées", po.vals.vitC);

  // Aliment supprimé de foods.json : tous les totaux « incomplet », nommé dans la liste.
  await page.evaluate(() => {
    const e = JSON.parse(localStorage.getItem("suivi-nutrition-v1"));
    e.journal.push({ id: "x1", alimentId: "ancien_pain", quantite: 2, heure: new Date().toISOString() });
    localStorage.setItem("suivi-nutrition-v1", JSON.stringify(e));
  });
  await page.reload();
  await page.locator(".aliment").first().waitFor({ state: "attached" });
  await onglet(page, "bilan");
  const vc = page.locator('#vue-bilan .ligne-nut[data-cle="vitC"]');
  await toucher(vc.locator('[data-act="manquants"]'));
  verif((await vc.locator(".manquants").textContent()).includes("aliment supprimé (ancien_pain)") && (await page.locator('#vue-bilan .ligne-nut[data-cle="energie"]').getAttribute("data-incomplet")) === "1", "aliment supprimé : totaux « incomplet », « aliment supprimé (ancien_pain) » nommé");
  await ctx.close();
}

console.log("\n13. Recherche et gestes");
{
  const { ctx, page } = await nouveauContexte();
  await ouvrir(page);
  const vus = () => page.locator(".aliment:visible .al-texte").allTextContents();
  await toucher(page.locator('.cat-tete[data-cat="Viandes et poissons"]')); // repliée : la recherche doit quand même y trouver l'œuf
  await toucher(page.locator('[data-act="chercher"]'));
  await page.locator("#cherche").fill("pois");
  verif((await vus()).join() === "Petits pois carottes U BIO (surgelés)", "recherche « pois » : seulement les petits pois carottes", (await vus()).join());
  await page.locator("#cherche").fill("oeuf");
  verif((await vus()).join() === "Œuf dur", "recherche « oeuf » : Œuf dur, même dans une catégorie repliée", (await vus()).join());
  await page.locator("#cherche").fill("zzz");
  verif((await vus()).length === 0 && (await page.locator("#cherche-rien").isVisible()), "recherche sans résultat : message");
  await toucher(page.locator('[data-act="chercher"]'));
  const enViandes = FOODS.aliments.filter((a) => a.categorie === "Viandes et poissons").length;
  verif((await vus()).length === FOODS.aliments.length - enViandes, "recherche fermée : tout revient, la catégorie repliée le reste");
  await toucher(page.locator('.cat-tete[data-cat="Viandes et poissons"]'));

  await ajouter(page, "oeuf", 2);
  await page.waitForFunction(() => document.querySelector("#e-kcal").textContent === "134");
  verif((await page.locator(".vol").count()) <= 1, "le total affiché arrive exactement à 134 kcal");
  await onglet(page, "journal");
  const tenir = async (ms) => {
    const r = await page.locator('[data-act="raz"]').boundingBox();
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(ms);
    await page.mouse.up();
  };
  await page.locator('[data-act="raz"]').scrollIntoViewIfNeeded();
  await tenir(300);
  verif((await page.locator(".j-ligne").count()) === 1 && (await page.locator("#feuille").isVisible()), "remise à zéro relâchée trop tôt : rien d'effacé, la confirmation s'ouvre");
  await fermer(page);
  await tenir(1100);
  verif((await page.locator(".j-ligne").count()) === 0 && (await page.locator("#feuille").isHidden()) && (await histoStocke(page)).at(-1).motif === "manuel", "remise à zéro tenue : journal vidé, journée archivée, pas de confirmation");
  await annulerToast(page);
  verif((await page.locator(".j-ligne").count()) === 1, "« Annuler » rend la journée");

  // Tirer la feuille : vrai glissement du doigt.
  const cdp = await ctx.newCDPSession(page);
  const glisser = async (y0, y1) => {
    const pt = (y) => [{ x: 195, y }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(y0) });
    for (let i = 1; i <= 8; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(y0 + ((y1 - y0) * i) / 8) });
      await page.waitForTimeout(25);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(450);
  };
  await onglet(page, "aliments");
  await toucher(page.locator('.al-info[data-id="oeuf"]'));
  await page.waitForTimeout(500);
  await glisser(600, 420);
  verif((await page.locator("#feuille").isVisible()) && (await page.locator("#feuille").evaluate((f) => f.scrollTop)) > 50, "glisser vers le haut : la feuille défile");
  await page.locator("#feuille").evaluate((f) => (f.scrollTop = 0));
  await glisser(200, 240);
  verif((await page.locator("#feuille").isVisible()) && (await page.locator("#feuille").evaluate((f) => f.getBoundingClientRect().bottom)) === 844, "tirée un peu : la feuille revient en place");
  await glisser(200, 480);
  verif((await page.locator("#feuille").isHidden()) && (await page.locator("#voile").isHidden()), "tirée vers le bas : la feuille se ferme");

  // Courbe : la bulle donne la pesée la plus proche du doigt.
  await page.evaluate(() => {
    const e = JSON.parse(localStorage.getItem("suivi-nutrition-v1"));
    e.pesees = [{ date: "2026-10-05", kg: 81.6 }, { date: "2026-10-12", kg: 81.1 }, { date: "2026-10-19", kg: 80.4 }];
    localStorage.setItem("suivi-nutrition-v1", JSON.stringify(e));
  });
  await page.reload();
  await page.locator(".aliment").first().waitFor({ state: "attached" });
  await onglet(page, "poids");
  await page.locator(".courbe").scrollIntoViewIfNeeded();
  const r = await page.locator(".courbe").boundingBox();
  await page.mouse.move(r.x + r.width * 0.55, r.y + r.height / 2);
  await page.mouse.down();
  verif((await page.locator(".bulle").textContent()) === "12/10/26 · 81,1 kg", "courbe : la bulle montre la pesée du milieu", await page.locator(".bulle").textContent());
  await page.mouse.move(r.x + r.width - 4, r.y + r.height / 2, { steps: 4 });
  verif((await page.locator(".bulle").textContent()) === "19/10/26 · 80,4 kg", "courbe : elle suit le doigt jusqu'à la dernière");
  await page.mouse.up();
  verif(await page.locator(".bulle").isHidden(), "courbe : la bulle disparaît quand on lâche");
  await ctx.close();
}
{
  // « Réduire les animations » : tout marche, sans mouvement.
  const { ctx, page } = await nouveauContexte({ reducedMotion: "reduce" });
  await ouvrir(page);
  await ajouter(page, "oeuf", 2);
  verif((await page.locator("#e-kcal").textContent()) === "134" && (await page.locator(".vol").count()) === 0, "animations réduites : total immédiat, rien ne vole");
  await toucher(page.locator('.al-info[data-id="oeuf"]'));
  await toucher(page.locator('#feuille [data-act="fermer"]'));
  verif(await page.locator("#feuille").isHidden(), "animations réduites : la feuille se ferme aussitôt");
  await ctx.close();
}

console.log("\n14. Eau du robinet");
{
  const { ctx, page } = await nouveauContexte({ viewport: { width: 375, height: 812 } });
  await ouvrir(page);
  const eau = page.locator('.aliment[data-id="eau_robinet"]');
  await ajouter(page, "eau_robinet", 1.5);
  verif((await eau.locator('[data-act="mode-q"]').count()) === 0 && (await eau.locator(".q").allTextContents()).map(net).join() === "0,5 L,1 L,1,5 L,2 L,2,5 L,3 L", "eau : boutons en litres, pas d'onglet Grammes", (await eau.locator(".q").allTextContents()).join());
  // Champ : litres, Entrée ou bouton « Ajouter ».
  const champ = page.locator("#g-eau_robinet");
  await champ.fill("0,75");
  await champ.press("Enter");
  const j = (await etatStocke(page)).journal;
  verif(j.length === 2 && j[1].quantite === 0.75 && !("unite" in j[1]), "champ : 0,75 litre enregistré");
  verif((await eau.locator(".bu").textContent()) === "Bu aujourd'hui : 2,25 L", "total du jour : 2,25 L", await eau.locator(".bu").textContent());
  // 2,25 L × 118,4 = 266,4 mg de calcium ; × 8,7 = 19,575 mg de magnésium ; × 22,2 = 49,95 mg de sodium.
  const t = await totaux(page);
  verif(proche(t.calcium.total, 266.4) && proche(t.magnesium.total, 19.575) && proche(t.sodium.total, 49.95) && t.energie.total === 0, "2,25 L : 266,4 mg de calcium, 19,575 de magnésium, 49,95 de sodium, 0 kcal");
  await champ.fill("1500");
  await toucher(eau.locator('[data-act="ajouter-g"]'));
  verif((await eau.locator(".champ-erreur").textContent()).includes("entre 0,05 et 10") && (await etatStocke(page)).journal.length === 2, "1500 refusé (litres, pas millilitres)");
  await toucher(page.locator('.al-info[data-id="eau_robinet"]'));
  verif((await lu(page.locator('#feuille [data-cle="calcium"]'))).includes("118,4 mg par litre") && (await page.locator('#feuille [data-cle="calcium"] .fiche-prov').textContent()).startsWith("Analyse : contrôle sanitaire") && (await page.locator("#feuille .fiche-grammes").count()) === 0, "fiche : analyse officielle citée");
  await fermer(page);
  await onglet(page, "journal");
  verif((await page.locator(".j-ligne").count()) === 2 && (await page.locator(".j-q").allTextContents()).map(net).join(" ; ") === "0,75 L ; 1,5 L", "journal : quantités en litres", (await page.locator(".j-q").allTextContents()).join(" ; "));
  await ctx.close();
}

console.log("\n15. Vraie dépense");
{
  // Du lundi 2 au lundi 30 novembre 2026 (aujourd'hui, 8 h) : 30 œufs par jour = 2010 kcal, −0,5 kg par semaine ; il manque la pesée du jour.
  // 2010 + 2 × 7700 / 28 = 2560 kcal ; marge √136 625 = 369,6 ; estimation des mêmes jours 2795,38 (détail dans test-calculs.mjs).
  const { ctx, page } = await nouveauContexte({ viewport: { width: 375, height: 812 } });
  await page.clock.install({ time: new Date(2026, 10, 30, 8, 0, 0) });
  await ctx.addInitScript(() => {
    if (localStorage.getItem("suivi-nutrition-v1")) return;
    const jour = (d) => `2026-11-${String(2 + d).padStart(2, "0")}`;
    const pesees = [85, 84.5, 84, 83.5].map((kg, s) => ({ date: jour(7 * s), kg }));
    localStorage.setItem("suivi-nutrition-v1", JSON.stringify({ jour: jour(28), journal: [], activite: { sante: 0, exercices: [], creatine: false }, pesees, reglages: { masseGrasse: 15 } }));
    const jours = Array.from({ length: 28 }, (_, d) => ({ jour: jour(d), motif: "minuit", journal: [{ id: `r${d}`, alimentId: "oeuf", quantite: 30 }], activite: { sante: 0, exercices: [], creatine: false } }));
    localStorage.setItem("suivi-nutrition-historique", JSON.stringify(jours));
  });
  await ouvrir(page);
  const carte = page.locator("#vraie-depense");
  await onglet(page, "poids");
  verif((await lu(carte)).includes("Il faut 4 semaines entre deux pesées, avec tes repas notés. Pèse-toi un matin pour avoir le résultat."), "pesée du jour absente : la carte la demande", await lu(carte));
  await peser(page, 83);
  verif((await lu(carte.locator(".gros"))) === "2 560 kcal par jour, à 370 près", "résultat : 2 560 kcal par jour, à 370 près", await lu(carte.locator(".gros")));
  verif((await carte.locator("dd").allTextContents()).map(net).join() === "2 010 kcal,+550 kcal,2 560 kcal", "détail : 2 010 mangées + 550 prises dans les réserves", (await carte.locator("dd").allTextContents()).join());
  verif((await lu(carte.locator(".message"))) === "L'appli estime 2 800 kcal en moyenne sur les mêmes jours. L'écart est plus petit que la marge : son estimation tient la route.", "comparaison : l'estimation tient dans la marge", await lu(carte.locator(".message")));
  verif((await lu(carte)).includes("Du 02/11/26 au 30/11/26, 28 jours notés sur 28. Tendance du poids : −0,5 kg par semaine."), "période, jours notés et tendance du poids");
  verif(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "pas de débordement à 375 px");
  await toucher(carte.locator("summary"));
  verif((await carte.locator(".citation li").count()) === 7 && (await lu(carte)).includes("1 kg de poids compte pour 7 700 kcal"), "« Comment c'est calculé » : la méthode et 7 sources");
  // « Hier » corrigé à 4 200 kcal actives : moyenne estimée + 4200 / 28 = 150 → 2945,38 ; écart 385 > 370 : l'appli surestime.
  await onglet(page, "activite");
  await saisir(page, "a-hier", "4200");
  await onglet(page, "poids");
  verif((await lu(carte.locator(".message"))) === "L'appli estime 2 950 kcal en moyenne sur les mêmes jours. Tu dépenses moins : environ 390 kcal de moins par jour. Ou alors, des repas n'ont pas été notés.", "« Hier » corrigé : la comparaison suit", await lu(carte.locator(".message")));
  await ctx.close();
}

console.log("\n16. Salle : choix de 1 à 4 séries");
{
  // 80 kg, 15 % : journée sédentaire 2681,5833 kcal ; 9,6 kcal par série ; 5 min par série. 2 œufs = 134 kcal.
  const SEDENTAIRE = 2681.5833333333333;
  const { ctx, page } = await nouveauContexte();
  await page.clock.install({ time: new Date(2027, 0, 1, 18, 0, 0) }); // vendredi
  await ouvrir(page);
  await ajouter(page, "oeuf", 2);
  await peser(page, 80);
  await onglet(page, "activite");
  const dep = async () => Number(await page.locator("#a-depense").getAttribute("data-total"));
  const total = () => lu(page.locator("#salle-total"));
  const cocher = async (id) => {
    await toucher(page.locator(`[data-act="exercice"][data-id="${id}"]`));
    // Le choix s'ouvre ou se ferme en glissant : on attend la fin du mouvement.
    await page.locator(`.exercice[data-id="${id}"] .exercice-choix`).evaluate((z) => Promise.all(z.getAnimations().map((a) => a.finished)));
  };
  const choisir = (id, x) => toucher(page.locator(`[data-act="series"][data-id="${id}"][data-n="${x}"]`));
  const choisies = () => page.locator('.exercice-choix:visible [data-act="series"][aria-pressed="true"]').evaluateAll((b) => b.map((x) => `${x.dataset.id} ${x.dataset.n}`).join());
  verif((await page.locator(".exercice-choix:visible").count()) === 0 && (await lu(page.locator('.exercice[data-id="developpe_couche"]'))).includes("2 séries"), "exercice non coché : nombre habituel affiché, pas de choix");
  await cocher("developpe_couche");
  const boutons = page.locator('.exercice[data-id="developpe_couche"] [data-act="series"]');
  verif((await boutons.allTextContents()).join() === "1,2,3,4" && (await choisies()) === "developpe_couche 2", "exercice coché : choix 1, 2, 3, 4, le nombre habituel (2) déjà pris", await choisies());
  await choisir("developpe_couche", 1);
  verif((await total()) === "1 exercice · 1 série · ~5 min · +10 kcal" && proche(await dep(), SEDENTAIRE + 9.6), "1 série : + 9,6 kcal, singulier", await total());
  // Arrondies une à une, les lignes feraient 2 682 + 0 + 10 = 2 692 pour un total de 2 691 : l'écart va dans la première.
  const lignes = async (bloc) => (await page.locator(`${bloc} dd`).allTextContents()).map(net).join("|");
  verif((await lignes("#a-depense")) === "2 681 kcal|0 kcal|10 kcal|2 691 kcal" && (await lignes("#vue-bilan .energie")) === (await lignes("#a-depense")), "carte de la dépense : l'addition affichée tombe juste (Activité et Bilan)", await lignes("#a-depense"));
  await choisir("developpe_couche", 4);
  await cocher("pec_fly");
  await choisir("pec_fly", 1);
  verif((await total()) === "2 exercices · 5 séries · ~25 min · +48 kcal" && proche(await dep(), SEDENTAIRE + 48) && (await lu(page.locator("#e-depense"))) === "/ 2 730 estimées", "4 + 1 séries : + 48 kcal, l'en-tête suit", await total());
  const tailles = await page.locator(".exercice-choix:visible button").evaluateAll((b) => b.map((x) => Math.min(x.offsetWidth, x.offsetHeight)));
  verif(tailles.length === 8 && Math.min(...tailles) >= 48, "choix des séries : cibles d'au moins 48 px", tailles.join());
  verif(JSON.stringify((await etatStocke(page)).activite.series) === '{"developpe_couche":4,"pec_fly":1}', "séries enregistrées avec la journée");
  await page.reload();
  await page.locator(".aliment").first().waitFor({ state: "attached" });
  await onglet(page, "activite");
  verif((await choisies()) === "developpe_couche 4,pec_fly 1" && proche(await dep(), SEDENTAIRE + 48), "après rechargement : mêmes séries, même dépense");
  await cocher("pec_fly");
  verif(proche(await dep(), SEDENTAIRE + 38.4), "décoché : ses séries ne comptent plus");
  await cocher("pec_fly");
  verif((await choisies()) === "developpe_couche 4,pec_fly 3" && proche(await dep(), SEDENTAIRE + 67.2), "recoché : de nouveau le nombre habituel (3)", await choisies());

  // Minuit vient de passer, l'appli montre encore la veille : ce qu'on y corrige reste à la veille.
  await page.clock.setSystemTime(new Date(2027, 0, 2, 0, 0, 10));
  await choisir("developpe_couche", 3);
  await saisir(page, "a-sante", "655");
  const veille = (await histoStocke(page)).at(-1);
  verif(veille.jour === "2027-01-01" && veille.activite.sante === 655 && JSON.stringify(veille.activite.series) === '{"developpe_couche":3,"pec_fly":3}', "juste après minuit : séries et calories tapées vont à la journée affichée", JSON.stringify(veille.activite));
  const e = await etatStocke(page);
  verif(e.jour === "2027-01-02" && e.activite.sante === 0 && (await page.locator("#a-sante").inputValue()) === "0" && (await page.locator("#a-hier").inputValue()) === "655" && (await page.locator(".exercice.coche").count()) === 0, "puis la nouvelle journée s'ouvre, vide, avec « Hier » à 655");
  // 1er janvier : 134 − (2681,5833 + 655 + 6 séries × 9,6 = 57,6) = −3260,1833.
  await onglet(page, "bilan");
  await toucher(page.locator('[data-act="bilan-vue"][data-vue="semaine"]'));
  verif((await page.locator(".semaine-titre").textContent()) === "Du 28 décembre au 3 janvier" && proche(Number(await page.locator('.sj[data-date="2027-01-01"]').getAttribute("data-solde")), -3260.1833333333334), "semaine à cheval sur deux années : solde du 1er janvier avec les séries choisies");
  await ctx.close();
}

console.log("\n7g. Stockage indisponible");
{
  const ctx = await nav.newContext(TELEPHONE);
  await ctx.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new Error("bloqué");
    };
  });
  const page = await ctx.newPage();
  surveiller(page);
  await ouvrir(page);
  verif(await page.locator("#bandeau-stockage").isVisible(), "bandeau « Stockage indisponible » affiché");
  await ajouter(page, "oeuf", 1);
  verif((await page.locator("#e-kcal").getAttribute("data-total")) !== "0", "l'appli marche quand même (en mémoire)");
  verif(await page.locator("#bandeau-stockage").isVisible(), "bandeau toujours là après un ajout");
  await ctx.close();
}

verif(requetesExternes.length === 0, "aucune requête vers un autre domaine", requetesExternes.slice(0, 3).join(" "));
verif(erreursJs.length === 0, "aucune erreur dans la console", erreursJs.slice(0, 5).join(" | "));
verif(dialogues === 0, "aucune boîte de dialogue du navigateur (confirm/alert)");

await nav.close();
serveur.close();
console.log(echecs ? `\nÉCHEC : ${echecs} sur ${total} vérifications` : `\nOK : ${total} vérifications dans le navigateur`);
process.exit(echecs ? 1 : 0);
