// Tests unitaires de calculs.js (Node, sans navigateur). Lancer : node outils/test-calculs.mjs
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as C from "../calculs.js";

const racine = join(dirname(fileURLToPath(import.meta.url)), "..");
const lire = (f) => JSON.parse(readFileSync(join(racine, "donnees", f), "utf8"));
const foods = lire("foods.json");
const refs = lire("references.json");
const activite = lire("activite.json");
const parId = C.indexAliments(foods);

let total = 0;
let echecs = 0;
function verif(cond, msg, detail = "") {
  total++;
  if (cond) console.log("  ok   " + msg);
  else {
    echecs++;
    console.error("  ÉCHEC " + msg + (detail ? ` → ${detail}` : ""));
  }
}
const proche = (a, b, tol = 1e-9) => a !== null && b !== null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

console.log("\nApports");
// Œuf : 2 œufs × 50 g × 1 = 100 g ; énergie 134 kcal/100 g (Ciqual 22010) → 134 kcal.
verif(C.grammesManges(parId.oeuf, 2) === 100, "2 œufs = 100 g mangés");
verif(C.apport(parId.oeuf, 2, "energie") === 134, "2 œufs = 134 kcal");
// Côte de porc : 200 g pesés × 0,66 = 132 g ; protéines 19,8 g/100 g → 26,136 g.
verif(proche(C.grammesManges(parId.cote_porc, 200), 132), "200 g de côte de porc = 132 g mangés (os retiré)");
verif(proche(C.apport(parId.cote_porc, 200, "proteines"), 26.136), "200 g de côte de porc = 26,136 g de protéines");
// foods.json n'a plus de case vide : la donnée manquante se teste sur une copie où la vitamine C de l'échine est vidée.
const troue = structuredClone(foods);
const echineTrouee = C.indexAliments(troue).echine_porc;
echineTrouee.valeurs.vitC = { v: null, brut: "-", unite: "mg", source: "ciqual", trace: false };
verif(C.apport(echineTrouee, 100, "vitC") === null, "donnée manquante : null (jamais 0)");
verif(C.apport(parId.haricots_verts, 150, "sodium") === 0 && parId.haricots_verts.valeurs.sodium.trace, "haricots verts : « < 0,01 g de sel » = 0");

console.log("\nTotaux");
const j = [
  { alimentId: "oeuf", quantite: 2 },
  { alimentId: "echine_porc", quantite: 150 },
  { alimentId: "kiwi_vert", quantite: 1 },
];
const t = C.totaux(j, troue);
verif(t.vitC.incomplet && t.vitC.manquants.length === 1 && t.vitC.manquants[0] === parId.echine_porc.nom, "vitamine C incomplète, échine nommée");
verif(!t.energie.incomplet, "énergie complète");
// kcal : 2 × 50 × 134/100 = 134 ; échine 150 × 0,74 = 111 g × 238/100 = 264,18 ; kiwi 90,8 × 60,9/100 = 55,2972 → 453,4772
verif(proche(t.energie.total, 453.4772), "total énergie = somme des apports (453,4772 kcal)");
verif(C.totaux([], foods).energie.total === 0, "journal vide : 0");
// Kiwi seul : 90,8 g × 81,9 mg / 100 = 74,3652 mg ; avec la vraie échine (traces) le total est complet.
const plein = C.totaux(j, foods);
verif(proche(t.vitC.total, 74.3652) && proche(plein.vitC.total, 74.3652) && !plein.vitC.incomplet, "vitamine C : même total avec la vraie échine, mais complet");

console.log("\nNutriments suivis");
{
  const cles = foods.nutriments.map((n) => n.cle);
  verif(cles.length === 41 && ["sucres", "fibres", "ags", "eau", "iode", "fruits_legumes", "viande_rouge"].every((c) => cles.includes(c)) && !cles.includes("sel"), "41 nutriments, dont les 7 ajoutés le 31/12/2026");
  const vides = foods.aliments.flatMap((a) => cles.filter((c) => typeof a.valeurs[c]?.v !== "number").map((c) => `${a.id}.${c}`));
  verif(vides.length === 0, `aucune case vide : ${foods.aliments.length} aliments × ${cles.length} nutriments`, vides.join());
  // Biotine (table allemande) : œuf dur 15,6 µg/100 g, échine 0,88. 2 œufs + 100 g d'échine pesée (74 g) : 15,6 + 0,6512 = 16,2512 µg.
  const b8 = C.totaux([{ alimentId: "oeuf", quantite: 2 }, { alimentId: "echine_porc", quantite: 100 }], foods).vitB8;
  verif(proche(b8.total, 16.2512) && !b8.incomplet, "biotine : 2 œufs + échine = 16,25 µg, total complet");
  // Avocat : ½ × 136 = 68 g × 13 mg / 100 = 8,84 mg de vitamine C.
  verif(proche(C.apport(parId.avocat, 0.5, "vitC"), 8.84), "½ avocat = 8,84 mg de vitamine C");
  // Familles : 300 g de ratatouille, 89 % de légumes → 267 g ; côte de porc 200 g pesés × 0,66 = 132 g de viande hors volaille.
  const fam = (id, q, cle) => C.apport(parId[id], q, cle);
  verif(proche(fam("ratatouille", 300, "fruits_legumes"), 267) && proche(fam("cote_porc", 200, "viande_rouge"), 132), "ratatouille 300 g = 267 g de légumes ; côte de porc 200 g = 132 g de viande hors volaille");
  verif(["cuisse_poulet", "filet_poulet", "lapin", "saumon"].every((id) => fam(id, 200, "viande_rouge") === 0) && ["pomme_de_terre", "jus_orange", "lentilles"].every((id) => fam(id, 1, "fruits_legumes") === 0), "volaille, lapin et saumon : pas de viande hors volaille ; pomme de terre, jus et lentilles : pas de fruits et légumes");
}

console.log("\nDépense");
verif(C.depense(activite, null, 15, { km: 5, exercices: [] }) === null, "sans poids : dépense inconnue");
// 80 kg, 15 % : repos = 370 + 21,6 × 80 × 0,85 = 1838,8 ; × 35/24 = 2681,583333…
// Marche 6,2 km : 6,2 × (3,8 − 1,5) × 80 / 5 = 228,16.
// Salle : 0,12 kcal par kg et par série menée à l'échec, récupération comprise : 1 série à 80 kg = 9,6 kcal ; durée affichée = 5 min par série.
// Développé couché 2 + développé incliné 2 + pec fly 3 + élévations poulie 3 = 10 séries → 96 kcal, 50 min.
const d = C.depense(activite, 80, 15, { km: 6.2, exercices: ["developpe_couche", "developpe_incline_smith", "pec_fly", "elevation_poulie"] });
verif(proche(d.repos, 1838.8), "repos Cunningham = 1838,8 kcal");
verif(proche(d.sedentaire, 2681.5833333333333), "journée sédentaire = 2681,58 kcal");
verif(proche(d.active, 228.16), "ancienne journée en km : marche 6,2 km = 228,16 kcal");
verif(proche(d.salle, 96) && d.minutesSalle === 50, "4 exercices, 10 séries : 50 min, 96 kcal");
verif(proche(d.total, 2681.5833333333333 + 228.16 + 96), "total = 3005,74 kcal");
// Calories actives de l'app Santé : ajoutées telles quelles, à la place de la marche calculée. 2681,5833 + 300 + 96 = 3077,5833.
const ds = C.depense(activite, 80, 15, { sante: 300, exercices: ["developpe_couche", "developpe_incline_smith", "pec_fly", "elevation_poulie"] });
verif(ds.active === 300 && proche(ds.total, 3077.5833333333333), "app Santé 300 kcal + 10 séries = 3077,58 kcal");
verif(C.depense(activite, 80, 15, { sante: 300, km: 6.2 }).active === 300 && proche(C.depense(activite, 80, 15, { sante: 0, km: 5 }).active, 184), "app Santé et km : jamais comptés deux fois ; 0 kcal → la marche des anciens km (5 km = 184)");
verif(C.depense(activite, 80, 15, C.activiteVide()).active === 0, "rien de noté : 0 kcal active");
// 85 kg : 1 série = 0,12 × 85 = 10,2 kcal ; pecs + épaules, 16 séries = 163,2 kcal.
verif(proche(C.kcalSalle(activite, 1, 85), 10.2) && proche(C.kcalSalle(activite, 16, 85), 163.2) && C.kcalSalle(activite, 1, null) === null, "85 kg : 10,2 kcal par série, 163,2 kcal pour 16 séries ; sans poids, inconnu");
verif(activite.salle.source.split(", ").every((k) => activite.sources[k]), "salle : les études citées sont dans la liste des sources");
// Jambes (leg extension 4 + leg curl 3 + adducteurs 3 = 10 séries) → 96 kcal à 80 kg.
const salle = (jour) => C.depense(activite, 80, 15, { km: 0, ...jour }).salle;
verif(proche(salle({ exercices: ["leg_extension", "leg_curl", "adducteurs"] }), 96), "jambes : 10 séries = 96 kcal");
verif(proche(salle({ exercices: ["leg_curl", "inconnu", "pec_fly"] }), 57.6), "id inconnu ignoré : leg curl 3 + pec fly 3 = 6 séries = 57,6 kcal");
verif(salle({ exercices: [] }) === 0 && salle({}) === 0, "aucun exercice : 0");
// Nombre de séries choisi, de 1 à 4 (habituel : développé couché 2, pec fly 3). 4 + 4 = 8 séries → 76,8 kcal, 40 min.
const choisi = { exercices: ["developpe_couche", "pec_fly"], series: { developpe_couche: 4, pec_fly: 4 } };
verif(proche(salle(choisi), 76.8) && C.depense(activite, 80, 15, choisi).minutesSalle === 40 && C.libelleSalle(activite, choisi) === "Développé couché, Pec fly (8 séries)", "séries choisies 4 + 4 : 76,8 kcal, 40 min");
verif(proche(salle({ ...choisi, series: { pec_fly: 1 } }), 28.8) && proche(salle({ ...choisi, series: undefined }), 48), "sans nombre noté (journée d'avant) : le nombre habituel");
const une = { exercices: ["pec_fly"], series: { pec_fly: 1, leg_curl: 4 } };
verif(proche(salle(une), 9.6) && C.libelleSalle(activite, une) === "Pec fly (1 série)", "un nombre gardé pour un exercice décoché ne compte pas ; « 1 série » au singulier");
// Ancien format (activite.seance) : modules de seances_anciennes, même formule.
// Pecs + épaules 12 séries → 115,2 kcal ; dos + épaules 12 → 115,2 ; jambes 10 → 96 ; jambes + épaules 16 → 153,6.
verif(proche(salle({ seance: "pecs_epaules" }), 115.2) && proche(salle({ seance: "dos_epaules" }), 115.2) && proche(salle({ seance: "jambes" }), 96) && proche(salle({ seance: "jambes_epaules" }), 153.6), "ancien format « seance » : 115,2, 115,2, 96 et 153,6 kcal");
verif(salle({ seance: "module_inconnu" }) === 0, "ancien module inconnu ignoré");
verif(C.libelleSalle(activite, { exercices: ["developpe_couche", "tirage_convergent"] }) === "Développé couché, Tirage convergent (4 séries)" && C.libelleSalle(activite, { seance: "jambes" }) === "Jambes (10 séries)" && C.libelleSalle(activite, {}) === "", "libellés courts de la salle (nouveau et ancien format)");
verif(activite.exercices.length === 12 && activite.exercices[1].id === "developpe_incline_smith" && activite.exercices.some((e) => e.id === "elevation_halteres") && !("seances" in activite), "12 exercices, développé incliné après le couché, élévations aux haltères, plus de modules affichés");
verif(JSON.stringify(C.activiteVide()) === '{"sante":0,"exercices":[],"creatine":false}', "activité vide : 0 kcal, exercices []");
// Créatine : ni la dépense, ni les repères ne changent (aucune référence officielle ne le demande).
verif(JSON.stringify(C.depense(activite, 80, 15, { sante: 300, creatine: true })) === JSON.stringify(C.depense(activite, 80, 15, { sante: 300, creatine: false })), "créatine cochée ou non : même dépense");

console.log("\nRéférences");
// Poids 80 kg, dépense estimée 3000 kcal, énergie MANGÉE 2000 kcal : les % de l'énergie et les « par MJ »
// portent sur l'énergie mangée (ANSES : part de l'apport énergétique) ; seule la ligne Énergie prend la dépense.
const ctx = { poids: 80, depense: 3000, energie: 2000 };
const r = (c) => C.referenceConcrete(refs.nutriments[c], ctx);
verif(r("energie").bas === 3000, "énergie : repère = dépense (3000)");
// Protéines en sèche : 1,6 à 2,5 g/kg × 80 = 128 à 200 g.
verif(r("proteines").type === "fourchette" && proche(r("proteines").bas, 128) && proche(r("proteines").haut, 200), "protéines en sèche : 1,6 à 2,5 g/kg × 80 = 128 à 200 g");
verif(refs.date === "2026-12-31" && refs.nutriments.proteines.par_kg.join() === "1.6,2.5", "references.json : date 2026-12-31, protéines [1,6 ; 2,5]");
// Glucides 40-55 % de 2000 kcal / 4 = 200 à 275 g ; lipides 20-35 % / 9 = 44,4 à 77,8 g ; graisses saturées 12 % / 9 = 26,7 g.
verif(proche(r("glucides").bas, 200) && proche(r("glucides").haut, 275), "glucides 40-55 % de 2000 kcal mangées / 4 = 200 à 275 g");
verif(proche(r("lipides").bas, 44.44444444444444) && proche(r("lipides").haut, 77.77777777777777), "lipides 20-35 % de 2000 kcal mangées / 9 = 44,4 à 77,8 g");
verif(r("ags").type === "max" && proche(r("ags").bas, 26.666666666666668), "graisses saturées : au plus 12 % de 2000 kcal / 9 = 26,7 g");
{
  // Les trois fourchettes tiennent ensemble en sèche : minimums de protéines (1,6 g/kg), glucides et lipides ≤ 100 % de l'énergie dès 1 280 kcal à 80 kg.
  const parts = (1.6 * 80 * 4) / 2000 + 0.4 + 0.2;
  verif(parts <= 1, "2000 kcal, 80 kg : les trois minimums tiennent dans l'énergie mangée", String(parts));
}
verif(["sucres:max:100", "fibres:min:30", "eau:min:2500", "iode:min:150", "fruits_legumes:min:400", "viande_rouge:max:100"].every((x) => { const [c, type, v] = x.split(":"); return r(c).type === type && r(c).bas === Number(v); }), "sucres ≤ 100 g, fibres ≥ 30 g, eau ≥ 2,5 L, iode ≥ 150 µg, fruits et légumes ≥ 400 g, viande hors volaille ≤ 100 g");
// ALA ≥ 1 % : 2000 × 1 / 100 / 9 = 2,2222 g.
verif(proche(r("ala").bas, 2.2222222222222223), "ALA ≥ 1 % de l'énergie mangée = 2,22 g");
verif(r("vitB8").bas === 40, "biotine : à atteindre 40 µg");
// B1 : 0,1 mg/MJ × 2000 kcal × 0,004184 = 0,8368 mg ; B3 : 1,6 × 8,368 = 13,3888 mg.
verif(proche(r("vitB1").bas, 0.8368) && proche(r("vitB3").bas, 13.3888), "B1 = 0,1 mg/MJ × 8,368 MJ mangés ; B3 = 1,6 mg/MJ");
verif(r("vitC").bas === 110, "vitamine C = 110 mg");
verif(r("manganese").bas === 2.8 && r("manganese").type === "min", "manganèse : à atteindre 2,8 mg");
verif(r("arachidonique") === null && r("vitK2") === null, "acide arachidonique et vitamine K2 : pas de référence officielle");
const sansRien = { poids: 80, depense: 3000, energie: 0 };
verif(C.referenceConcrete(refs.nutriments.glucides, sansRien).raison === "energie" && C.referenceConcrete(refs.nutriments.vitB1, sansRien).raison === "energie", "rien mangé : références en % ou par MJ inconnues (raison « energie »)");
verif(C.referenceConcrete(refs.nutriments.energie, sansRien).bas === 3000, "rien mangé : l'énergie garde la dépense comme repère");
verif(C.referenceConcrete(refs.nutriments.proteines, { poids: null, depense: null, energie: 500 }).raison === "poids", "sans poids : protéines inconnues (raison « poids »)");
verif(C.referenceConcrete(refs.nutriments.vitC, { poids: null, depense: null, energie: 0 }).bas === 110, "sans poids : référence fixe connue");
verif(C.etatReference(2400, r("sodium")).etat === "depasse", "sodium 2400 mg > 2300 : dépassé");
verif(C.etatReference(2000, r("sodium")).etat === "ok", "sodium 2000 mg : ok");
// Fourchette : % par rapport à la borne basse. Glucides 150 g → 75 %, sous ; 250 g → 125 %, ok ; 300 g → 150 %, dépassé.
const g = (x) => C.etatReference(x, r("glucides"));
verif(proche(g(150).pct, 75) && g(150).etat === "sous" && proche(g(250).pct, 125) && g(250).etat === "ok" && g(300).etat === "depasse", "fourchette : % de la borne basse (75 %, 125 %), états sous, ok, dépassé");
verif(proche(C.etatReference(55, r("vitC")).pct, 50), "vitamine C 55 mg = 50 %");

console.log("\nTri des repères");
{
  // Totaux posés à la main ; 80 kg, 2000 kcal mangées.
  const x = C.totaux([], foods);
  const pose = (cle, total, incomplet = false) => Object.assign(x[cle], { total, incomplet });
  pose("vitC", 55); //          110 mg à atteindre → 50 %
  pose("magnesium", 304); //    380 mg → 80 %
  pose("fer", 11); //           11 mg → atteint pile
  pose("proteines", 250); //    fourchette 128 à 200 g → 125 % du maximum
  pose("glucides", 210); //     fourchette 200 à 275 g → bon
  pose("sodium", 4600); //      2300 mg au plus → 200 %
  const s = C.resumeReperes(x, refs, foods, ctx);
  const cles = (l) => l.map((e) => e.cle);
  verif(s.bons.length + s.remonter.length + s.baisser.length === 38 && s.incomplets.length === 0, "38 repères : 41 nutriments moins énergie, acide arachidonique et vitamine K2");
  verif(s.baisser.map((e) => `${e.cle}:${Math.round(e.pct)}`).join() === "sodium:200,proteines:125", "à baisser : du plus loin au plus proche, en % du maximum", JSON.stringify(s.baisser));
  verif(s.remonter.slice(-2).map((e) => `${e.cle}:${Math.round(e.pct)}`).join() === "vitC:50,magnesium:80" && s.remonter[0].pct === 0, "à remonter : du plus bas au plus haut");
  verif(["fer", "glucides", "sucres", "ags", "viande_rouge"].every((c) => cles(s.bons).includes(c)), "atteints : minimum pile, fourchette, et 0 sous un maximum");
  // Donnée manquante : le vrai total est plus haut. Minimum atteint et dépassement restent sûrs ; le reste est incomplet.
  pose("vitC", 55, true);
  pose("fer", 11, true);
  pose("sodium", 4600, true);
  pose("sucres", 20, true);
  pose("glucides", 210, true);
  const m = C.resumeReperes(x, refs, foods, ctx);
  verif(cles(m.incomplets).sort().join() === "glucides,sucres,vitC" && cles(m.bons).includes("fer") && cles(m.baisser).includes("sodium"), "donnée manquante : seuls un minimum atteint et un dépassement restent sûrs", cles(m.incomplets).join());
  verif(cles(C.resumeReperes(x, refs, foods, { poids: 80, depense: 3000, energie: 0 }).remonter).every((c) => !["glucides", "lipides", "ala", "vitB1"].includes(c)), "rien mangé : les repères en % de l'énergie sont laissés de côté");
}

console.log("\nCréatine : jours notés");
{
  const h = (jour, creatine, motif = "minuit") => ({ jour, motif, journal: [], activite: { creatine } });
  // Le 28/11, les 28 derniers jours vont du 01/11 au 28/11.
  const histo = [h("2026-10-31", true), h("2026-11-01", true), h("2026-11-10", true), h("2026-11-10", true), h("2026-11-12", true, "manuel"), h("2026-11-13", false), { jour: "2026-11-14", motif: "minuit", journal: [] }];
  const e = (creatine) => ({ jour: "2026-11-28", activite: { ...C.activiteVide(), creatine } });
  verif(C.joursCreatine(e(true), histo) === 3 && C.joursCreatine(e(false), histo) === 2, "28 derniers jours : 01/11, 10/11 (compté une fois) et aujourd'hui ; ni le 31/10, ni une remise à zéro");
}

console.log("\nAffichage");
verif(C.formater(1234.56, "kcal") === "1 235", "kcal à l'unité", C.formater(1234.56, "kcal"));
verif(C.formater(12.345, "g") === "12,3", "g à 0,1");
verif(C.formater(0.012345, "mg") === "0,0123", "mg à 3 chiffres significatifs");
verif(C.formater(null, "mg") === "—", "null affiché —");
const nEau = foods.nutriments.find((n) => n.cle === "eau");
verif(C.formaterNutriment(2710, nEau) === "2,71 L" && C.formaterNutriment(0, nEau) === "0 L" && C.formaterNutriment(null, nEau) === "— L", "eau : affichée en litres");
verif(C.libelleQuantite(parId.avocat, 0.5) === "½ avocat", "½ avocat");
verif(C.libelleQuantite(parId.oeuf, 1) === "1 œuf" && C.libelleQuantite(parId.oeuf, 2) === "2 œufs", "1 œuf, 2 œufs");
verif(C.libelleQuantite(parId.riz_complet, 150) === "150 g", "150 g");

console.log("\nEau du robinet");
{
  // Médianes du contrôle sanitaire, en mg par litre : Ca 118,4 ; Mg 8,7 ; K 1,4 ; Na 22,2 ; Cu 0,083. Zinc : Ciqual 18066, 0,011 mg/100 g.
  // 1,5 L → 177,6 ; 13,05 ; 2,1 ; 33,3 ; 0,1245 ; et 1500 × 0,011 / 100 = 0,165.
  const eau = parId.eau_robinet;
  const p = (c) => C.apport(eau, 1.5, c);
  verif(proche(p("calcium"), 177.6) && proche(p("magnesium"), 13.05) && proche(p("potassium"), 2.1) && proche(p("sodium"), 33.3) && proche(p("cuivre"), 0.1245) && proche(p("zinc"), 0.165), "1,5 L : Ca 177,6, Mg 13,05, K 2,1, Na 33,3, Cu 0,1245, Zn 0,165 mg");
  verif(["energie", "proteines", "glucides", "lipides", "fer", "manganese", "selenium"].every((c) => p(c) === 0), "eau : 0 kcal, 0 macro ; fer, manganèse et sélénium sous le seuil de mesure → 0");
  verif(p("eau") === 1500 && parId.eau_robinet.valeurs.eau.v === 100, "1,5 L bu = 1500 g d'eau");
  verif(C.libelleQuantite(eau, 0.5) === "0,5 L" && C.libelleQuantite(eau, 2) === "2 L", "0,5 L (pas ½ L), 2 L");
  verif(C.teneurTable(eau.valeurs.calcium, foods.nutriments.find((n) => n.cle === "calcium")) === "11,8 mg (118,4 mg par litre)", "fiche : la valeur de l'analyse est citée", C.teneurTable(eau.valeurs.calcium, foods.nutriments.find((n) => n.cle === "calcium")));
  verif(C.lireSaisie("1,75", C.SAISIE_LITRES).valeur === 1.75 && C.lireSaisie("1500", C.SAISIE_LITRES).erreur && C.lireSaisie("0", C.SAISIE_LITRES).erreur, "champ en litres : 1,75 accepté, 1500 et 0 refusés");
}

console.log("\nJournée");
verif(C.jourLocal(new Date(2026, 10, 4, 23, 59)) === "2026-11-04", "date locale");
const e0 = { jour: "2026-11-04", journal: [{ id: "a" }], activite: { pas: 5, km: 1, seance: "jambes", creatine: true }, pesees: [{ date: "2026-11-04", kg: 80 }], reglages: { masseGrasse: 14 } };
verif(C.changementDeJour(e0, [], new Date(2026, 10, 4, 23, 59, 59)) === null, "même jour : rien");
const ch = C.changementDeJour(e0, [], new Date(2026, 10, 5, 0, 0, 1));
verif(ch.etat.jour === "2026-11-05" && ch.etat.journal.length === 0 && ch.etat.activite.sante === 0 && ch.etat.activite.exercices.length === 0, "minuit : journée vide");
verif(ch.historique.length === 1 && ch.historique[0].jour === "2026-11-04" && ch.historique[0].journal.length === 1 && ch.historique[0].activite.seance === "jambes", "minuit : veille archivée");
verif(ch.etat.pesees.length === 1 && ch.etat.reglages.masseGrasse === 14, "pesées et masse grasse conservées");
verif(e0.journal.length === 1, "état d'origine non modifié");
verif(C.decalerJour("2026-03-01", -1) === "2026-02-28", "décalage de date");

console.log("\nPesées");
const pes = [
  { date: "2026-11-01", kg: 80 },
  { date: "2026-11-03", kg: 81 },
  { date: "2026-11-10", kg: 79 },
];
verif(C.poidsDuJour(pes, "2026-11-04") === 81, "poids du jour = dernière pesée avant");
verif(C.poidsDuJour(pes, "2026-10-31") === null, "avant toute pesée : null");
const tab = C.tableauPesees(pes);
verif(tab[0].variation === null && tab[1].variation === 1 && tab[2].variation === -2, "variations");
verif(!("moyenne7" in tab[1]), "plus de moyenne sur 7 jours (une pesée par semaine)");

console.log("\nPesée du lundi");
{
  // Pesées les lundis 02/11 (80,0) et 09/11 (79,4).
  const lundis = [{ date: "2026-11-02", kg: 80 }, { date: "2026-11-09", kg: 79.4 }];
  verif(C.poidsDuJour(lundis, "2026-11-04") === 80 && C.poidsDuJour(lundis, "2026-11-08") === 80 && C.poidsDuJour(lundis, "2026-11-09") === 79.4, "la pesée du lundi sert toute la semaine (mercredi, dimanche), la suivante dès le lundi");
  // Dépense d'un mercredi sans pesée ce jour-là : celle du lundi (80 kg) → 2681,5833 kcal sans activité.
  verif(proche(C.depense(activite, C.poidsDuJour(lundis, "2026-11-04"), 15, { km: 0, seance: null }).total, 2681.5833333333333), "dépense du mercredi 04/11 calculée avec la pesée du lundi 02/11");
  const etatP = { jour: "2026-11-10", journal: [], activite: C.activiteVide(), pesees: lundis, reglages: { masseGrasse: 15 } };
  const sem = (lundi, e = etatP) => C.bilanSemaine({ lundi, aujourdhui: e.jour, etat: e, historique: [], foods, activite }).poids;
  const p1 = sem("2026-11-02");
  // Semaine du 02/11 : début 80,0 (lun. 02/11), fin 79,4 (lun. 09/11) → −0,6 kg (79,4 − 80 = −0,6 à l'arrondi près).
  verif(p1.debut.date === "2026-11-02" && p1.fin.date === "2026-11-09" && proche(p1.difference, -0.6, 1e-12), "semaine du 02/11 : 80,0 → 79,4 kg");
  verif(C.texteEvolutionPoids(p1) === "Poids : 80,0 kg (lun. 02/11) → 79,4 kg (lun. 09/11), soit −0,6 kg", "texte de l'évolution", C.texteEvolutionPoids(p1));
  const p2 = sem("2026-11-09");
  verif(p2.debut.kg === 79.4 && p2.fin === null && p2.difference === null, "semaine du 09/11 : pas encore de pesée de fin");
  verif(C.texteEvolutionPoids(p2) === "Poids de début : 79,4 kg (lun. 09/11). Résultat à la pesée de lundi prochain (16/11).", "texte « résultat à la pesée de lundi prochain »", C.texteEvolutionPoids(p2));
  // Pesée faite le dimanche 08/11 au lieu du lundi 09/11 : début de la semaine du 09/11.
  const dim = [{ date: "2026-11-02", kg: 80 }, { date: "2026-11-08", kg: 79.6 }];
  const p3 = sem("2026-11-09", { ...etatP, pesees: dim });
  verif(p3.debut.date === "2026-11-08" && p3.debut.kg === 79.6, "pesée du dimanche 08/11 = début de la semaine du 09/11");
  verif(C.textePesee(p3.debut) === "79,6 kg (dim. 08/11)", "pesée datée « dim. 08/11 »");
  // Rappel : lundi sans pesée du jour → oui ; lundi pesé → non ; mardi → non.
  verif(C.rappelPesee("2026-11-16", lundis) && !C.rappelPesee("2026-11-09", lundis) && !C.rappelPesee("2026-11-17", lundis), "rappel du lundi seulement si pas encore pesé");
}

console.log("\nBilan de la semaine");
{
  // Œuf dur (Ciqual 22010), 50 g : 134 kcal, 13,5 g P, 0,52 g G, 8,62 g L pour 100 g → 67 kcal et 6,75 g P par œuf.
  // Masse grasse 15 %, sans activité, 80 kg : 370 + 21,6 × 68 = 1838,8 × 35/24 = 2681,5833 kcal.
  const oeufs = (n) => [{ id: `o${n}`, alimentId: "oeuf", quantite: n, heure: "2026-11-02T08:00:00.000Z" }];
  const etat = {
    jour: "2026-11-05",
    journal: oeufs(1),
    activite: { sante: 0, exercices: [], creatine: true },
    pesees: [{ date: "2026-11-02", kg: 80 }, { date: "2026-11-05", kg: 79.5 }],
    reglages: { masseGrasse: 15 },
  };
  const historique = [
    { jour: "2026-10-31", motif: "minuit", journal: oeufs(3), activite: { pas: 0, km: 0, seance: null, creatine: false } },
    { jour: "2026-11-02", motif: "minuit", journal: oeufs(2), activite: { sante: 250, exercices: ["developpe_couche", "pec_fly"], creatine: true } },
    { jour: "2026-11-03", motif: "manuel", journal: oeufs(6), activite: { pas: 0, km: 0, seance: null, creatine: false } },
    { jour: "2026-11-04", motif: "minuit", journal: oeufs(2), activite: { pas: 1, km: 1, seance: null, creatine: false } },
    { jour: "2026-11-04", motif: "minuit", journal: oeufs(2), activite: { pas: 7000, km: 5, seance: "jambes", creatine: true } },
  ];
  const b = C.bilanSemaine({ lundi: "2026-11-02", aujourdhui: "2026-11-05", etat, historique, foods, activite });
  const [lu, ma, me, je, ve, sa, di] = b.jours;
  verif(b.jours.map((j) => j.nomJour).join() === "lundi,mardi,mercredi,jeudi,vendredi,samedi,dimanche" && b.dimanche === "2026-11-08", "7 jours, du lundi au dimanche");
  verif(C.lundiDe("2026-11-08") === "2026-11-02" && C.lundiDe("2026-11-02") === "2026-11-02" && C.lundiDe("2026-11-05") === "2026-11-02", "lundi de la semaine (dimanche, lundi, jeudi)");
  verif(C.estDimanche("2026-11-08") && !C.estDimanche("2026-11-07"), "dimanche reconnu");
  // Lundi (format actuel) : 2 œufs = 134 kcal ; app Santé 250 kcal ; développé couché 2 + pec fly 3 = 5 séries × 9,6 = 48 kcal ;
  // dépense 2681,5833 + 250 + 48 = 2979,5833 ; solde 134 − 2979,5833 = −2845,5833.
  verif(lu.etat === "rempli" && lu.totaux.energie === 134 && lu.active === 250 && proche(lu.depense, 2979.5833333333333) && proche(lu.solde, -2845.5833333333333) && lu.poids === 80 && lu.salle === "Développé couché, Pec fly (5 séries)", "lundi (app Santé + exercices) : 134 kcal, solde −2845,58, pesée 80 kg");
  // Mardi : seule une archive « manuel » (6 œufs) → exclue → non rempli.
  verif(ma.etat === "non rempli" && ma.solde === null && ma.totaux.energie === 0, "mardi : archive « manuel » exclue → non rempli");
  // Mercredi : deux archives « minuit » → 2 + 2 œufs = 268 kcal ; activité de la dernière : 5 km, jambes.
  // Ancien format (« seance »: "jambes", 10 séries → 96 kcal). Dépense : 2681,5833 + marche 5 × 2,3 × 80 / 5 = 184 + 96 = 2961,5833 ; solde −2693,5833.
  verif(me.totaux.energie === 268 && proche(me.active, 184) && me.salle === "Jambes (10 séries)" && proche(me.depense, 2961.5833333333333) && proche(me.solde, -2693.5833333333333), "mercredi (anciens km et module) : 2 archives « minuit » concaténées (268 kcal), solde −2693,58");
  // Jeudi (aujourd'hui) : état en cours, 1 œuf = 67 kcal ; pesée 79,5 kg : 370 + 21,6 × 79,5 × 0,85 = 1829,62 × 35/24 = 2668,1958 ; solde −2601,1958.
  verif(je.etat === "en cours" && je.totaux.energie === 67 && je.poids === 79.5 && proche(je.depense, 2668.195833333333) && proche(je.solde, -2601.195833333333) && je.activite.creatine, "jeudi (aujourd'hui) : « en cours », 67 kcal, solde −2601,20");
  verif([ve, sa, di].every((j) => j.etat === "à venir" && j.depense === null), "vendredi à dimanche : à venir");
  // Jours TERMINÉS remplis (lundi, mercredi) : 134 + 268 = 402 kcal ; dépense 2979,5833 + 2961,5833 = 5941,1667 ;
  // solde −5539,1667 ; moyenne −2769,5833 ; protéines (13,5 + 27) / 2 = 20,25.
  // Avec aujourd'hui (en cours) : 469 kcal ; dépense 8609,3625 ; solde −8140,3625 (3 jours).
  const t = b.totaux;
  verif(t.jours === 2 && t.mange === 402 && proche(t.depense, 5941.166666666667) && proche(t.solde, -5539.166666666667) && proche(t.soldeMoyen, -2769.5833333333335) && proche(t.proteinesMoyennes, 20.25), "jours terminés : 2 jours, 402 kcal, solde −5539,17, moyenne −2769,58, 20,25 g de protéines");
  const ta = b.totauxAvecAujourdhui;
  verif(ta.jours === 3 && ta.mange === 469 && proche(ta.depense, 8609.3625) && proche(ta.solde, -8140.3625), "avec aujourd'hui : 3 jours, 469 kcal, solde −8140,36");
  // Moyennes par jour (lundi 2 œufs, mercredi 4) : 3 œufs = 150 g → 201 kcal, 15,6 × 1,5 = 23,4 µg de biotine. Ni aujourd'hui, ni les jours vides.
  const moy = C.moyennesSemaine(b, foods);
  verif(proche(moy.energie.total, 201) && proche(moy.vitB8.total, 23.4) && !moy.vitB8.incomplet && Object.keys(moy).length === 41, "moyennes par jour : 201 kcal et 23,4 µg de biotine sur 2 jours");
  // Début = dernière pesée au lundi 02/11 ou avant (80) ; fin = première pesée au 09/11 ou après : aucune.
  verif(b.poids.debut.kg === 80 && b.poids.fin === null && b.poids.difference === null, "poids : début 80 kg, fin attendue lundi prochain");
  verif(C.verdictSemaine(b) === "Déficit de 5 539 kcal sur la semaine (2 jours remplis)", "verdict (jours terminés) : déficit de 5 539 kcal", C.verdictSemaine(b));
  verif(C.verdictAvecAujourdhui(b) === "Avec aujourd'hui (en cours) : déficit de 8 140 kcal (3 jours)", "verdict avec aujourd'hui : déficit de 8 140 kcal", C.verdictAvecAujourdhui(b));
  // Séries choisies, gardées dans l'archive : pec fly 1 au lieu de 3 → 9,6 kcal ; 134 − (2681,5833 + 9,6) = −2557,1833.
  const archive = { jour: "2026-11-03", motif: "minuit", journal: oeufs(2), activite: { sante: 0, exercices: ["pec_fly"], series: { pec_fly: 1 } } };
  const ch = C.bilanSemaine({ lundi: "2026-11-02", aujourdhui: "2026-11-05", etat, historique: [archive], foods, activite }).jours[1];
  verif(proche(ch.solde, -2557.1833333333334) && ch.salle === "Pec fly (1 série)", "jour passé : la dépense garde les séries choisies ce jour-là", JSON.stringify(ch.solde));
  // Semaine précédente : le samedi 31 a un journal mais aucune pesée à cette date ou avant → dépense inconnue, non compté.
  const b0 = C.bilanSemaine({ lundi: "2026-10-26", aujourdhui: "2026-11-05", etat, historique, foods, activite });
  verif(b0.jours[5].etat === "dépense inconnue" && b0.totaux.jours === 0 && b0.totaux.solde === 0, "jour sans pesée : « dépense inconnue », non compté");
  verif(C.moyennesSemaine(b0, foods) === null, "aucun jour compté : pas de moyennes");
  verif(C.verdictSemaine(b0).startsWith("Aucun jour terminé") && b0.totauxAvecAujourdhui === null && C.verdictAvecAujourdhui(b0) === null, "semaine sans jour compté ni journée en cours : verdict explicite");
  // Seulement de l'eau aujourd'hui : rien de mangé → « non rempli », pas un déficit de 2 668 kcal.
  const be = C.bilanSemaine({ lundi: "2026-11-02", aujourdhui: "2026-11-05", etat: { ...etat, journal: [{ id: "e", alimentId: "eau_robinet", quantite: 2 }] }, historique, foods, activite });
  verif(be.jours[3].etat === "non rempli" && be.jours[3].solde === null && be.totauxAvecAujourdhui === null, "jour avec de l'eau seulement : non rempli, aucun déficit compté");
  // Surplus : 40 œufs aujourd'hui = 2680 kcal… on prend 60 œufs (4020 kcal) : 4020 − 2681,5833 = +1338,42.
  const bs = C.bilanSemaine({ lundi: "2026-11-02", aujourdhui: "2026-11-02", etat: { ...etat, jour: "2026-11-02", journal: oeufs(60) }, historique: [], foods, activite });
  // Aujourd'hui seul : pas de jour terminé ; la ligne « avec aujourd'hui » donne le surplus.
  verif(bs.totaux.jours === 0 && proche(bs.totauxAvecAujourdhui.solde, 1338.4166666666667) && C.verdictAvecAujourdhui(bs) === "Avec aujourd'hui (en cours) : surplus de 1 338 kcal (1 jour)", "surplus : signe +, journée en cours au singulier", C.verdictAvecAujourdhui(bs));

  // CSV
  const csv = C.csvSemaine(b, { genereLe: "2026-11-05 20:15", profil: "Homme adulte.", masseGrasse: 15 });
  const lignes = csv.slice(1).split("\r\n");
  verif(csv.charCodeAt(0) === 0xfeff, "CSV : commence par le BOM UTF-8");
  verif(lignes.length === 22 && lignes.at(-1) === "", "CSV : 21 lignes (5 d'en-tête, vide, titres, 7 jours, vide, total, total avec aujourd'hui, moyenne, poids, verdict, verdict avec aujourd'hui)", String(lignes.length));
  verif(lignes[10].startsWith("2026-11-05;jeudi;en cours;67;2668;-2601;"), "CSV : aujourd'hui « en cours »", lignes[10]);
  verif(lignes[6] === "Date;Jour;État;kcal mangées;Dépense (kcal);Solde (kcal);Protéines (g);Glucides (g);Lipides (g);Calories actives (kcal);Séance;Créatine;Poids (kg)" && lignes.slice(7, 14).every((l) => l.split(";").length === 13), "CSV : 13 colonnes séparées par « ; »", lignes[6]);
  // Lundi : 134 ; 2980 ; −2846 ; P 13,5 ; G 0,52 → 0,5 ; L 8,62 → 8,6 ; 250 kcal actives ; exercices ; créatine oui ; 80,0 kg.
  verif(lignes[7] === "2026-11-02;lundi;rempli;134;2980;-2846;13,5;0,5;8,6;250;Développé couché, Pec fly (5 séries);oui;80,0", "CSV : ligne du lundi (exercices cochés), virgule décimale", lignes[7]);
  verif(lignes[8] === "2026-11-03;mardi;non rempli;;2682;;;;;0;;non;", "CSV : mardi non rempli (dépense affichée, pas de solde)", lignes[8]);
  verif(lignes[9].includes(";184;Jambes (10 séries);") && lignes[13].startsWith("2026-11-08;dimanche;à venir;"), "CSV : ancien module du mercredi, dimanche à venir");
  // Moyennes (jours terminés) : 402 / 2 = 201 ; 5941,1667 / 2 = 2970,58 → 2971 ; −2769,58 → −2770 ; P 20,25 → 20,3 ; G 0,78 → 0,8 ; L 12,93 → 12,9.
  verif(lignes[15] === "Total (jours terminés comptés);;2 jours;402;5941;-5539", "CSV : total des jours terminés", lignes[15]);
  verif(lignes[16] === "Total avec aujourd'hui (en cours);;3 jours;469;8609;-8140", "CSV : total avec aujourd'hui", lignes[16]);
  verif(lignes[17] === "Moyenne par jour;;;201;2971;-2770;20,3;0,8;12,9", "CSV : moyenne", lignes[17]);
  verif(lignes[18] === "Poids;80,0 kg (lun. 02/11);;;Résultat à la pesée de lundi prochain (09/11).", "CSV : poids de début, fin en attente (cellule vide)", lignes[18]);
  verif(lignes[19] === "Verdict;Déficit de 5 539 kcal sur la semaine (2 jours remplis)" && lignes[20] === "Verdict avec aujourd'hui;Avec aujourd'hui (en cours) : déficit de 8 140 kcal (3 jours)", "CSV : les deux verdicts", lignes[19] + " | " + lignes[20]);
  verif(!/\d\.\d/.test(csv.replace(/\d{4}-\d{2}-\d{2}/g, "")), "CSV : aucun point décimal");
}

console.log("\nExplications des nutriments");
{
  const ex = lire("explications.json");
  const TEXTES = ["role", "sante", "fourchette", "trop_peu", "trop"];
  const cles = foods.nutriments.map((n) => n.cle).sort();
  verif(JSON.stringify(Object.keys(ex.nutriments).sort()) === JSON.stringify(cles), `les ${cles.length} nutriments de foods.json, ni plus ni moins`);
  const entrees = Object.entries(ex.nutriments);
  const incompletes = entrees.filter(([, e]) => TEXTES.some((c) => typeof e[c] !== "string" || !e[c].trim()) || !Array.isArray(e.sources) || !e.sources.length).map(([k]) => k);
  verif(incompletes.length === 0, "chaque entrée : 5 textes non vides et au moins une source", incompletes.join());
  const inconnues = entrees.flatMap(([k, e]) => e.sources.filter((s) => !ex.sources[s]).map((s) => `${k} → ${s}`));
  verif(inconnues.length === 0, "chaque source citée est déclarée", inconnues.join());
  verif(Object.values(ex.sources).every((s) => s.titre && s.url), "chaque source a un titre et une URL");
  const points = entrees.flatMap(([k, e]) => TEXTES.filter((c) => /\d\.\d/.test(e[c])).map((c) => `${k}.${c}`));
  verif(points.length === 0 && !/\d\.\d/.test(ex.avertissement), "aucun nombre à point décimal dans les textes", points.join());
  verif(typeof ex.avertissement === "string" && ex.avertissement.trim().length > 0, "avertissement présent");
  const cr = activite.creatine;
  verif(cr.explication.length === 4 && cr.explication.every((x) => x.trim() && !/\d\.\d/.test(x)) && cr.sources.length >= 4, "créatine : 4 paragraphes et leurs sources");
}

console.log("\nAjout en grammes");
{
  // Œuf dur (pièce de 50 g, part 1) : 150 g → 150 g mangés ; 134 kcal, 13,5 g P, 1,72 mg Fe pour 100 g
  // → 201 kcal, 20,25 g P, 2,58 mg Fe. Les grammes ne sont PAS multipliés par le poids d'une pièce (50 g).
  verif(C.grammesManges(parId.oeuf, 150, "g") === 150 && C.apport(parId.oeuf, 150, "energie", "g") === 201, "œuf, 150 g : 150 g mangés, 201 kcal");
  verif(proche(C.apport(parId.oeuf, 150, "proteines", "g"), 20.25) && proche(C.apport(parId.oeuf, 150, "fer", "g"), 2.58), "œuf, 150 g : 20,25 g de protéines, 2,58 mg de fer");
  // Ancien format (sans unité) : 3 œufs = 3 × 50 = 150 g, même résultat ; 2 œufs = 100 g = 134 kcal.
  verif(C.grammesManges(parId.oeuf, 3) === 150 && C.apport(parId.oeuf, 2, "energie") === 134 && C.apport(parId.oeuf, 2, "energie", undefined) === 134, "entrée sans unité : nombre de pièces, comme avant");
  // Pain de mie complet (tranche de 35,7 g) : 75 g → 268 × 0,75 = 201 kcal ; 8,1 × 0,75 = 6,075 g P ; 1,5 × 0,75 = 1,125 mg Fe.
  verif(proche(C.apport(parId.pain_complet, 75, "energie", "g"), 201) && proche(C.apport(parId.pain_complet, 75, "proteines", "g"), 6.075) && proche(C.apport(parId.pain_complet, 75, "fer", "g"), 1.125), "pain, 75 g : 201 kcal, 6,075 g P, 1,125 mg Fe");
  // Kiwi vert, mangé avec la peau : 120 g → 60,9 × 1,2 = 73,08 kcal ; vitamine C 81,9 × 1,2 = 98,28 mg.
  verif(proche(C.apport(parId.kiwi_vert, 120, "energie", "g"), 73.08) && proche(C.apport(parId.kiwi_vert, 120, "vitC", "g"), 98.28), "kiwi vert avec peau, 120 g : 73,08 kcal, 98,28 mg de vitamine C");
  // Côte de porc (aliment en grammes, pesée avec l'os, part 0,66) : 200 g → 132 g mangés → 164 × 1,32 = 216,48 kcal ; 19,8 × 1,32 = 26,136 g P.
  verif(proche(C.grammesManges(parId.cote_porc, 200, "g"), 132) && proche(C.apport(parId.cote_porc, 200, "energie", "g"), 216.48) && proche(C.apport(parId.cote_porc, 200, "proteines"), 26.136), "côte de porc, 200 g pesés : part comestible 0,66 appliquée, 216,48 kcal");
  // Journal mêlant les formats : 2 œufs (ancien) + 150 g d'œuf + 75 g de pain → 134 + 201 + 201 = 536 kcal.
  const tg = C.totaux([{ alimentId: "oeuf", quantite: 2 }, { alimentId: "oeuf", quantite: 150, unite: "g" }, { alimentId: "pain_complet", quantite: 75, unite: "g" }], foods);
  verif(proche(tg.energie.total, 536), "totaux : ancien format et grammes mélangés = 536 kcal");
  verif(C.libelleQuantite(parId.oeuf, 150, "g") === "150 g" && C.libelleQuantite(parId.oeuf, 152.5, "g") === "152,5 g" && C.libelleQuantite(parId.oeuf, 2) === "2 œufs", "libellés : « 150 g », « 152,5 g », « 2 œufs »");
  verif(C.quantitesG(parId.banane).join() === "50,100,150,200,250,300" && C.quantitesG(parId.pain_complet).join() === "25,50,75,100,150" && C.quantitesG(parId.jus_orange).join() === "100,200,300,400", "boutons de grammes : défaut et surcharges de foods.json");
  // Validation du champ (1 à 5 000 g).
  const s = (t) => C.lireSaisie(t, C.SAISIE_GRAMMES);
  verif(s("150,5").valeur === 150.5 && s("150.5").valeur === 150.5 && s("1").valeur === 1 && s("5000").valeur === 5000, "valide : « 150,5 », « 150.5 », 1, 5000");
  verif(["0", "-5", "5001", "abc", "", "1,2,3"].every((t) => s(t).erreur), "refusé : 0, négatif, 5001, texte, vide, « 1,2,3 »");
}

console.log("\nAudit : tailles, cuisson, facteur des acides gras, mélange, aliment supprimé, étiquettes");
{
  // Tomates cerises (Ciqual 20172, pour 100 g : 31,8 kcal, vit. C 21,8 mg, potassium 330 mg).
  // 8 moyennes = 8 × 17 = 136 g → 43,248 kcal, 29,648 mg de vit. C, 448,8 mg de K ; 5 petites = 5 × 8 = 40 g → 12,72 kcal.
  const to = parId.tomates_cerises;
  verif(C.grammesManges(to, 8, undefined, "moyenne") === 136 && proche(C.apport(to, 8, "energie", undefined, "moyenne"), 43.248) && proche(C.apport(to, 8, "vitC", undefined, "moyenne"), 29.648) && proche(C.apport(to, 8, "potassium", undefined, "moyenne"), 448.8), "8 tomates cerises moyennes = 136 g : 43,248 kcal, 29,648 mg vit. C, 448,8 mg K");
  verif(C.grammesManges(to, 5, undefined, "petite") === 40 && proche(C.apport(to, 5, "energie", undefined, "petite"), 12.72), "5 petites = 40 g : 12,72 kcal");
  // Onglet Grammes : 100 g → 31,8 kcal (la taille ne joue pas).
  verif(proche(C.apport(to, 100, "energie", "g", "moyenne"), 31.8), "tomates en grammes : 100 g = 31,8 kcal");
  verif(C.libelleQuantite(to, 8, undefined, "moyenne") === "8 tomates cerises (moyennes)" && C.libelleQuantite(to, 1, undefined, "petite") === "1 tomate cerise (petite)", "libellés « 8 tomates cerises (moyennes) », « 1 tomate cerise (petite) »");
  verif(to.tailles.map((t) => `${t.id}:${t.poids_g}`).join() === "petite:8,moyenne:17" && to.taille_defaut === "moyenne", "tailles : petite 8 g, moyenne 17 g, moyenne par défaut, pas de grande");
  const tt = C.totaux([{ alimentId: "tomates_cerises", quantite: 8, taille: "moyenne" }, { alimentId: "oeuf", quantite: 1 }], foods);
  verif(proche(tt.energie.total, 43.248 + 67), "journal : tomates avec taille + œuf à l'ancien format = 110,248 kcal");

  // Cuisse de poulet (Ciqual 36002 : 192 kcal, 13,5 g de lipides, ALA 0,22, linoléique 2,56, protéines 17,3 pour 100 g),
  // rétention du gras 0,6287. 200 g pesés × 0,73 = 146 g mangés.
  // Lipides : 13,5 × 0,6287 = 8,48745 g/100 g → 12,391677 g. Énergie : 192 − 9 × 13,5 × 0,3713 = 146,88705 kcal/100 g → 214,455093 kcal.
  // ALA : 0,22 × 0,6287 × 1,46 = 0,20193844 g ; linoléique 2,56 × 0,6287 × 1,46 = 2,34982912 g ; protéines inchangées 25,258 g.
  const cu = parId.cuisse_poulet;
  verif(cu.cuisson.retention_lipides === 0.6287 && cu.valeurs.lipides.v === 13.5 && cu.valeurs.energie.v === 192, "cuisse : rétention 0,6287, valeurs Ciqual intactes (13,5 g, 192 kcal)");
  verif(proche(C.apport(cu, 200, "lipides"), 12.391677) && proche(C.apport(cu, 200, "energie"), 214.455093), "cuisse 200 g : 12,39 g de lipides, 214,46 kcal");
  // Graisses saturées : 3,85 × 0,6287 × 1,46 = 3,53392270 g (rétention comprise, comme les autres acides gras).
  verif(proche(C.apport(cu, 200, "ags"), 3.5339227), "cuisse 200 g : graisses saturées × rétention = 3,53 g");
  verif(proche(C.apport(cu, 200, "ala"), 0.20193844) && proche(C.apport(cu, 200, "linoleique"), 2.34982912) && proche(C.apport(cu, 200, "proteines"), 25.258), "cuisse 200 g : oméga × rétention, protéines inchangées");
  // Pas de cuisson pour les autres viandes : côte de porc 200 g → 132 g × 164 / 100 = 216,48 kcal (inchangé).
  verif(proche(C.apport(parId.cote_porc, 200, "energie"), 216.48) && C.teneur(parId.cote_porc, "lipides") === parId.cote_porc.valeurs.lipides.v, "côte de porc : aucune correction");

  // Acides gras d'un pain : recette (huiles et farines), ramenée aux lipides de l'étiquette.
  // Tartines : pain de campagne (7100) + 5,2 % d'huile de colza (17130) = 1,3 + 5,2 = 6,5 g de lipides, comme l'étiquette → facteur 1.
  // 2 tranches = 75 g : ALA (0,04 + 5,2 % × 7,83) × 0,75 = 0,33537 g ; linoléique (0,49 + 5,2 % × 18,6) × 0,75 = 1,0929 g ; lipides 4,875 g.
  const ta = parId.tartines_campagne;
  verif(ta.lipides_ciqual === 6.5 && ta.facteur_acides_gras === 1, "tartines : recette à 6,5 g de lipides, facteur 1");
  verif(proche(C.apport(ta, 2, "ala"), 0.33537) && proche(C.apport(ta, 2, "linoleique"), 1.0929) && proche(C.apport(ta, 2, "lipides"), 4.875), "tartines 2 tranches : ALA 0,335 g, linoléique 1,093 g, lipides 4,875 g");
  // Pain complet : 3,6 % d'huile de tournesol + 62 % de farine T110 = 4,53 g de lipides, étiquette 4,2 → facteur 4,2 / 4,53.
  // 75 g : oléique 1,1224 × 4,2 / 4,53 × 0,75 = 0,7804768… g ; graisses saturées 0,4 × 0,75 = 0,3 g (étiquette, sans facteur).
  const pt = parId.pain_complet;
  verif(proche(C.apport(pt, 75, "oleique", "g"), (1.1224 * 4.2 / 4.53) * 0.75) && proche(C.apport(pt, 75, "ags", "g"), 0.3), "pain complet 75 g : oléique × facteur, graisses saturées de l'étiquette sans facteur");

  // Poivrons : moyenne au tiers de 20087, 20085, 20168. Vit. C : (121 + 26,9 + 121) / 3 = 89,6333 mg ;
  // Lipides Ciqual du mélange : « < 0,5 » (rouge) et « < 0,5 » (vert) sont des valeurs non mesurées → pas de facteur.
  // 150 g : vit. C 134,45 mg ; ALA (0 + 0 + 0,02) / 3 × 1,5 = 0,01 g ; linoléique (0 + 0 + 0,05) / 3 × 1,5 = 0,025 g.
  const po = parId.poivrons;
  verif(proche(po.valeurs.vitC.v, 89.63333333333333) && po.valeurs.vitC.codes.join() === "20087,20085,20168" && !("ciqual" in po), "poivrons : vit. C = moyenne au tiers (89,63 mg), trois codes");
  verif(po.facteur_acides_gras === undefined && po.lipides_ciqual === undefined, "poivrons : pas de facteur (lipides Ciqual « < 0,5 »)");
  verif(proche(C.apport(po, 150, "vitC"), 134.45) && proche(C.apport(po, 150, "ala"), 0.01) && proche(C.apport(po, 150, "linoleique"), 0.025), "poivrons 150 g : vit. C 134,45 mg, ALA 0,01 g, linoléique 0,025 g");
  // Petits pois carottes : 70 % de 20084 + 30 % de 20208 ; facteur des acides gras 0,7 / 0,418.
  const pc = parId.petits_pois_carottes;
  verif(proche(C.apport(pc, 300, "energie"), 159) && proche(C.apport(pc, 300, "vitA"), 1168.2) && proche(C.apport(pc, 300, "ala"), 3 * 0.0224 * 0.7 / 0.418), "petits pois carottes 300 g : 159 kcal, vit. A 1 168 µg, ALA 0,113 g");
  // Étiquette « < 0,5 » ou « ≈ 0 » : valeur non mesurée, pas de facteur (sinon les oméga tomberaient à 0).
  verif(["brocolis", "oignons", "haricots_verts", "jus_orange"].every((id) => parId[id].facteur_acides_gras === undefined), "étiquette « < 0,5 » ou « ≈ 0 » : pas de facteur des acides gras");
  verif(proche(C.apport(parId.brocolis, 150, "ala"), 1.5 * 0.1971 * 0.42 / 0.663) && proche(C.apport(parId.lapin, 100, "oleique"), 0.76 * 2.29 * 11.6 / 9.2) && proche(C.apport(parId.lapin, 100, "linoleique"), 0.76 * 1.87 * 11.6 / 9.2), "brocolis et lapin : oméga d'une autre entrée, ramenés aux lipides de l'aliment");
  verif(proche(C.apport(parId.oeuf, 2, "selenium"), 23.8) && proche(C.apport(parId.cote_porc, 200, "phosphore"), 1.32 * 210) && proche(C.apport(parId.riz_complet, 100, "phosphore"), 282), "œuf, côte de porc, riz : valeurs que Ciqual contredit elle-même remplacées");

  // Aliment supprimé : tous les totaux « incomplets », avec « aliment supprimé (id) ».
  const ts = C.totaux([{ alimentId: "ancien_pain", quantite: 2 }, { alimentId: "oeuf", quantite: 2 }], foods);
  verif(foods.nutriments.every((n) => ts[n.cle].incomplet && ts[n.cle].manquants.join() === "aliment supprimé (ancien_pain)") && ts.energie.total === 134, "aliment supprimé : tout « incomplet », nommé « aliment supprimé (ancien_pain) », l'œuf compté");

  // E3 : étiquette dont le texte n'est pas un simple nombre.
  const nut = (c) => foods.nutriments.find((n) => n.cle === c);
  verif(C.teneurTable(parId.huile_tournesol.valeurs.energie, nut("energie")) === "900 kcal (étiquette : 828 kcal pour 100 ml (100 ml = 92 g d'huile))", "huile de tournesol : 900 kcal (étiquette : …)", C.teneurTable(parId.huile_tournesol.valeurs.energie, nut("energie")));
  verif(C.teneurTable(parId.jus_orange.valeurs.energie, nut("energie")) === "38 kcal (étiquette : 40 kcal pour 100 ml)" && C.teneurTable(parId.jus_orange.valeurs.lipides, nut("lipides")) === "0,0 g (étiquette : ≈ 0 g pour 100 ml)", "jus d'orange : valeur pour 100 g puis le texte de l'étiquette, sans unité en double");
  verif(C.teneurTable(parId.oeuf.valeurs.fer, nut("fer")) === "1,72 mg", "valeur Ciqual simple : inchangée");
  verif(C.teneurTable(parId.pain_complet.valeurs.epa, nut("epa")) === "traces (compté 0)" && C.teneurTable(parId.poivrons.valeurs.dha, nut("dha")) === "traces (compté 0)" && C.teneurTable(parId.pain_complet.valeurs.ala, nut("ala")).includes("recette : "), "recette ou moyenne faite de « < seuil » : « traces (compté 0) »");
  verif(parId.jus_orange.notes.includes("−16 %") && parId.jus_orange.poids_source.includes("g ; masse volumique"), "jus d'orange : notes et poids_source corrigés");
}

console.log("\nVraie dépense (repas et balance)");
{
  // 30 œufs par jour = 30 × 67 = 2010 kcal. Du lundi 2 au lundi 30 novembre : 28 jours.
  const jour = (n) => C.decalerJour("2026-11-02", n);
  const repas = (jours, n = () => 30) => jours.map((d) => ({ jour: jour(d), motif: "minuit", journal: [{ id: `r${d}`, alimentId: "oeuf", quantite: n(d) }], activite: { sante: 0, exercices: [] } }));
  const suite = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
  const calc = (kilos, historique, aujourdhui = 28, journal = []) =>
    C.vraieDepense({ etat: { jour: jour(aujourdhui), journal, activite: C.activiteVide(), pesees: kilos.map(([d, kg]) => ({ date: jour(d), kg })), reglages: { masseGrasse: 15 } }, historique, foods, activite });
  const LUNDIS = [[0, 85], [7, 84.5], [14, 84], [21, 83.5], [28, 83]];
  // 2 kg perdus en 28 jours : 2 × 7700 / 28 = 550 kcal par jour ; 2010 + 550 = 2560. Le repas d'aujourd'hui ne compte pas.
  // Marge : pesées à 0, 7, 14, 21, 28 jours, somme des carrés autour de 14 = 490 ; (2 × 0,5 × 7700)² / 490 = 121 000 ;
  // valeur d'un kilo : 2/28 × 1750 = 125 ; √(121 000 + 125²) = √136 625.
  // Estimation des mêmes jours : poids moyen (85 + 84,5 + 84 + 83,5) / 4 = 84,25 ; (370 + 21,6 × 0,85 × 84,25) × 35/24 = 2795,3770833.
  const r = calc(LUNDIS, repas(suite(0, 28)), 28, [{ id: "x", alimentId: "oeuf", quantite: 100 }]);
  verif(proche(r.depense, 2560) && proche(r.mange, 2010) && proche(r.kgParSemaine, -0.5) && r.du === "2026-11-02" && r.au === "2026-11-30" && r.notes === 28 && r.jours === 28, "−0,5 kg par semaine en mangeant 2010 : 2560 kcal par jour", JSON.stringify(r));
  verif(proche(r.marge, Math.sqrt(136625)) && proche(r.estimee, 2795.377083333333), "marge ± 370 ; estimation des mêmes jours 2795", JSON.stringify(r));
  // Pesée du milieu avec 1 kg d'eau en trop : même dépense, marge plus large (écart √(2/3) kg ; 4 × 2/3 × 7700² / 392 = 403 333,33).
  const eau = calc([[0, 85], [14, 85], [28, 83]], repas(suite(0, 28)));
  verif(proche(eau.depense, 2560) && proche(eau.marge, Math.sqrt(1210000 / 3 + 15625)), "1 kg d'eau au milieu : dépense inchangée, marge plus large (± 647)", JSON.stringify(eau));
  // Repas qui changent : 14 jours à 2010 puis 14 à 2680, dépense 2780 : −770 puis −100 kcal par jour, soit −0,1 puis −0,012987 kg.
  const k = (d) => 85 - (d <= 14 ? d * 770 : 14 * 770 + (d - 14) * 100) / 7700;
  const change = calc([0, 7, 14, 21, 28].map((d) => [d, k(d)]), repas(suite(0, 28), (d) => (d < 14 ? 30 : 40)));
  verif(proche(change.depense, 2780, 1e-8), "repas plus gros à mi-parcours : 2780 kcal retrouvées", String(change.depense));
  // Prise de poids : +1 kg en 28 jours = 275 kcal mises en réserve ; 2010 − 275 = 1735.
  verif(proche(calc([[0, 80], [28, 81]], repas(suite(0, 28))).depense, 1735), "prise de poids : 1735 kcal, sous ce qui est mangé");
  // Pesées un autre jour que le lundi (mercredi 4 novembre → jeudi 3 décembre, 29 jours) : 2010 + 2 × 7700 / 29.
  const autre = calc([[2, 85], [31, 83]], repas(suite(0, 31)), 31);
  verif(autre.jours === 29 && proche(autre.depense, 2010 + 15400 / 29), "pesées hors du lundi : 29 jours comptés");
  // Jours non notés : 3 sur 28, comptés comme la moyenne ; 6 sur 28 (22 notés, il en faut 22,4) : pas de résultat.
  const trous = calc(LUNDIS, repas(suite(0, 28).filter((d) => ![3, 10, 20].includes(d))));
  verif(proche(trous.depense, 2560) && trous.notes === 25, "3 jours non notés : même résultat, 25 jours notés sur 28");
  const resto = calc(LUNDIS, repas(suite(0, 28), (d) => (d === 5 ? 11 : d === 12 ? 12 : 30)));
  // 11 œufs = 737 kcal, sous 800 : écarté. 12 œufs = 804 kcal : gardé, moyenne (26 × 2010 + 804) / 27 = 1965,3333.
  verif(resto.notes === 27 && proche(resto.mange, 53064 / 27), "jour sous 800 kcal : compté comme non noté", JSON.stringify(resto));
  const vides = calc(LUNDIS, repas(suite(0, 22)));
  verif(vides.manque === "repas" && vides.notes === 22 && vides.jours === 28, "6 jours non notés sur 28 : pas de résultat", JSON.stringify(vides));
  // 10 semaines de pesées : 8 au plus. Sans repas notés des jours 14 à 34, la période se raccourcit à 6 semaines (35 jours sur 42).
  const dix = suite(0, 11).map((s) => [7 * s, 85 - s / 2]);
  verif(calc(dix, repas(suite(0, 70)), 70).du === jour(14), "période : les 8 dernières semaines");
  const court = calc(dix, repas(suite(0, 70).filter((d) => d < 14 || d > 34)), 70);
  verif(court.du === jour(28) && court.notes === 35 && court.jours === 42 && proche(court.depense, 2560), "début mal noté : période raccourcie, même résultat", JSON.stringify(court));
  // Pas assez de recul : la première date possible.
  verif(calc([], []).date === null && calc([], []).manque === "pesees", "aucune pesée : pas de date");
  verif(calc([[0, 85], [21, 83.5]], repas(suite(0, 28))).date === "2026-11-30" && calc([[0, 85], [70, 83]], [], 70).date === jour(98), "moins de 4 semaines ou longue pause : date du résultat");
}

console.log("\nverifier détecte les erreurs de foods.json");
{
  const { execFile } = await import("node:child_process");
  const { writeFileSync, mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dossier = mkdtempSync(join(tmpdir(), "suivi-nutrition-"));
  // [ce qui est faussé, texte attendu dans le rapport (null = 0 écart), modification]
  const ESSAIS = [
    ["copie intacte : 0 écart", null, () => {}],
    ["teneur du mélange fausse", "poivrons vitC : v = 90", (p) => (p.poivrons.valeurs.vitC.v = 90)],
    ["somme des parts ≠ 1", "somme des parts", (p) => (p.poivrons.ciqual_melange[0].part = 0.5)],
    ["nom d'une composante faux", "nom officiel", (p) => (p.poivrons.ciqual_melange[1].nom = "Poivron vert")],
    ["facteur des acides gras faux", "facteur des acides gras", (p) => (p.tartines_campagne.facteur_acides_gras = 4)],
    ["teneur de la table allemande fausse", "oeuf vitB8 : v = 20", (p) => (p.oeuf.valeurs.vitB8.v = 20)],
    ["nom allemand faux", "absent de la table allemande", (p) => (p.oeuf.bls[0].nom = "Ei")],
    ["teneur d'une entrée voisine fausse", "pomme_de_terre selenium : v = 5", (p) => (p.pomme_de_terre.valeurs.selenium.v = 5)],
    ["acide gras d'un voisin pas ramené aux lipides", "lapin oleique : v = 2.29", (p) => (p.lapin.valeurs.oleique.v = 2.29)],
    ["acide gras d'une recette de pain faux", "pain_complet oleique : v = 2", (p) => (p.pain_complet.valeurs.oleique.v = 2)],
    ["part de légumes fausse", "ratatouille fruits_legumes : v = 100", (p) => (p.ratatouille.valeurs.fruits_legumes.v = 100)],
    ["case vidée", "oeuf fer : v = None", (p) => (p.oeuf.valeurs.fer.v = null)],
    ["nutriment absent", "oeuf : nutriment iode absent", (p) => delete p.oeuf.valeurs.iode],
  ];
  // Quatre à la fois : chaque contrôle relit la table entière.
  const reste = ESSAIS.entries();
  const resultats = [];
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (const [i, [, , modif]] of reste) {
      const f = structuredClone(foods);
      modif(C.indexAliments(f));
      const chemin = join(dossier, `foods-${i}.json`);
      writeFileSync(chemin, JSON.stringify(f));
      resultats[i] = await new Promise((fin) => execFile("python3", ["-I", join(racine, "outils", "ciqual.py"), "verifier", chemin], { encoding: "utf8" }, (e, sortie) => fin({ code: e ? e.code : 0, sortie })));
    }
  }));
  ESSAIS.forEach(([nom, attendu], i) => {
    const { code, sortie } = resultats[i];
    verif(attendu === null ? code === 0 : code === 1 && sortie.includes(attendu), attendu === null ? nom : `${nom} : signalé`, `code ${code}, ${sortie.split("\n").slice(3, 5).join(" ")}`);
  });
  rmSync(dossier, { recursive: true, force: true }); // dossier temporaire créé par ce test
}

console.log(echecs ? `\nÉCHEC : ${echecs} sur ${total} vérifications` : `\nOK : ${total} vérifications des calculs`);
process.exit(echecs ? 1 : 0);
