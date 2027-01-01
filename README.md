# Suivi nutrition

Appli web personnelle de suivi calorique et nutritionnel, pensée pour le téléphone et le pouce.
Je touche un aliment, je choisis une quantité, et le total du jour se met à jour, avec le pourcentage des références officielles (ANSES, EFSA, OMS).

Indicateurs suivis (41, liste `nutriments` de `donnees/foods.json`) :
- macros : énergie, protéines, glucides, sucres, fibres, lipides, graisses saturées, eau ;
- oméga : acide oléique (oméga 9), acides linoléique et arachidonique (oméga 6), ALA, EPA, DHA (oméga 3) ;
- vitamines : A, B1, B2, B3, B5, B6, B8, B9, B12, C, D, E, K1, K2 ;
- minéraux : fer, calcium, magnésium, potassium, sodium, zinc, phosphore, manganèse, sélénium, iode, cuivre ;
- aliments : fruits et légumes, viande hors volaille (vue Semaine seulement : son repère est par semaine).

Chaque aliment a une valeur pour chaque indicateur : l'étiquette du produit d'abord, sinon la table française Ciqual, sinon la table allemande BLS. La fiche « i » dit d'où vient chaque chiffre.

Site statique (HTML, CSS, JavaScript sans framework ni CDN), installable sur l'écran d'accueil, utilisable hors ligne. Aucune requête réseau à l'usage, aucun compte : tout reste dans le stockage du téléphone.

Onglets : **Aliments** (ajout en un toucher, fiche « i » avec la provenance de chaque chiffre), **Journal** (ajouts du jour, suppression, remise à zéro), **Bilan** (tous les indicateurs avec leur repère, dépense, repères santé et moyennes de la semaine), **Activité** (calories de l'app Santé, exercices de salle cochés, créatine), **Poids** (pesées, variation, courbe, masse grasse).

## Fichiers

- `index.html`, `styles.css`, `app.js` : l'interface.
- `calculs.js` : **tous** les calculs, sans DOM (apports, totaux, références, dépense, dates, pesées, bilan de la semaine).
- `stockage.js` : enregistrement sur l'appareil (localStorage), avec bandeau d'avertissement si le stockage est indisponible.
- `donnees/foods.json` : indicateurs suivis et aliments. Les `valeurs` des tables sont remplies par `outils/ciqual.py`, jamais à la main ; seules les valeurs d'étiquette ou d'analyse le sont, avec leur source. Champs particuliers, dont l'ordre de priorité est expliqué en tête de `outils/ciqual.py` : `ciqual_melange` (moyenne de plusieurs entrées, ex. poivrons), `voisins` (autre entrée Ciqual pour un seul nutriment), `graisses` (huiles, graines et farines d'une recette, pour les oméga des pains), `bls` et `bls_pour` (table allemande), `famille` (part qui compte en fruits et légumes ou en viande), `tailles` (ex. tomates cerises), `cuisson` (gras laissé dans le plat, cuisse de poulet), `facteur_acides_gras` (écrit par `remplir` pour un produit dont les lipides viennent de l'étiquette).
- `donnees/references.json` : références ANSES, EFSA, OMS et WCRF (homme adulte), avec sources et date.
- `donnees/activite.json` : méthode de calcul de la dépense, exercices de salle, ce que change la créatine, vraie dépense (et anciens modules, pour les journées déjà enregistrées).
- `donnees/explications.json` : pour chaque indicateur, à quoi il sert, son intérêt, les apports conseillés, ce qui se passe en dessous et au-dessus, avec les sources. Dans le Bilan, toucher une ligne ouvre cette explication avec le total du jour ou la moyenne de la semaine.
- `manifest.webmanifest`, `sw.js`, `icons/` : installation et hors ligne.
- `outils/` : `ciqual.py` (remplissage et vérification des données), `serveur.mjs`, `icones.mjs`, tests.
- `sources/` : fichiers officiels téléchargés (Ciqual, BLS, USDA, ANSES, EFSA, OMS, contrôles de l'eau), gardés sur le PC ; voir `sources/LISEZMOI.md`.
- `SPEC.md` : cahier des charges et décisions.

## Ouvrir en local

```bash
npm install
npm run serve
```

Puis ouvrir http://127.0.0.1:5191/ .

## Tester

```bash
npm test
```

Lance `verifier` (chaque valeur de foods.json recalculée depuis les tables), les tests de `calculs.js` en Node, puis les tests dans Edge headless au format téléphone (ajouts recalculés à la main, toute la grille, donnée manquante, persistance, remise à zéro, passage de minuit, dépense, affichage à 375 px, thème sombre, hors ligne, recherche, gestes, zoom bloqué). Captures d'écran dans `outils/captures/`.

## Installer sur l'iPhone

Une fois le site en ligne (GitHub Pages par exemple) : ouvrir l'adresse dans **Safari**, toucher **Partager**, puis **« Sur l'écran d'accueil »**. L'appli s'ouvre alors en plein écran d'un geste et marche sans réseau.

## Ajouter en grammes

Tout aliment peut s'ajouter en grammes. Un aliment en pièces (œuf, tranche, fruit, portion, cuillère, brique) a deux onglets « Pièces | Grammes » ; un aliment déjà en grammes (riz, viandes, légumes) garde ses boutons. Dans les deux cas, un champ « g » accepte n'importe quelle quantité de 1 à 5 000 g (virgule ou point) : « Ajouter » ou la touche Entrée ajoute, jamais la simple sortie du champ.

- Les grammes sont ceux de l'aliment tel que la fiche le décrit : poids pesé avec l'os pour une viande (la part comestible s'applique), poids du fruit mangé (kiwi vert avec la peau). Ils ne sont jamais multipliés par le poids d'une pièce.
- Les boutons de grammes d'un aliment en pièces viennent de `quantites_g` dans `donnees/foods.json` (sinon 50 à 300 g). Ce sont des raccourcis, pas des valeurs nutritionnelles.
- Une entrée en grammes sur un aliment en pièces porte `"unite": "g"` dans le journal ; les entrées sans ce champ gardent leur sens d'origine.

## Ajouter un aliment

1. Chercher l'entrée Ciqual : `python3 -I outils/ciqual.py chercher "pois chiche"` (code, nom officiel, kcal, protéines, glucides, lipides). Prendre l'état tel que pesé (cru, surgelé cru…), jamais « cuit » pour un aliment pesé cru.
2. Ajouter une entrée dans `donnees/foods.json > aliments` en copiant une entrée voisine : `id`, `nom`, `categorie` (une de `categories`), `icone`, `unite` (`"g"` ou le nom de la pièce, avec `unite_pluriel`), `quantites`, `poids_unite_g` et `poids_source` pour une pièce, `part_comestible` et sa source, `etat`, `a_confirmer`, `source_valeurs` (`"ciqual"` ou `"estime"`), `ciqual: { code, nom }` avec le nom officiel exact, `bls: [{ code, nom, part }]` pour ce que Ciqual ne donne pas (B8, K2, iode…), `famille` si c'est un fruit, un légume ou de la viande, `notes`, et `"valeurs": {}`. L'extrait local de la table allemande ne contient que les aliments déjà utilisés : pour un nouveau, lire sa fiche sur https://www.blsdb.de/ et l'ajouter à `sources/bls/bls-4.0-extraits.json`.
3. `python3 -I outils/ciqual.py remplir` puis `python3 -I outils/ciqual.py verifier` (doit finir sans écart ; il contrôle aussi la cohérence de chaque entrée Ciqual, énergie et acides gras, et écrit `outils/rapport-verification.txt`) ; `python3 -I outils/ciqual.py manquants` montre ce qui manque.
4. `npm test`.
5. Changer `VERSION` dans `sw.js`.

## Saisir une étiquette

Pour un produit de marque, l'étiquette prime pour l'énergie, les macros, les sucres, les graisses saturées, les fibres et le sel (`sodium` = sel ÷ 2,5). Dans `valeurs` de l'aliment, remplacer chacun de ces nutriments par :

```json
"energie": { "v": 255, "brut": "255", "unite": "kcal", "source": "etiquette", "date": "2026-11-10", "photo": "sources/etiquettes/pain_complet-2026-11-10.jpg", "trace": false }
```

Ranger la photo dans `sources/etiquettes/`. `remplir` ne touche jamais une valeur dont la source est `"etiquette"`, et `verifier` ne la compare pas aux tables (elle se vérifie sur la photo). Mettre `a_confirmer` à `false` une fois l'énergie et les macros saisies, relever le poids d'une tranche, signaler tout écart de plus de 15 % avec Ciqual, puis `npm test` et changer `VERSION`.

## Calories de l'app Santé

Une appli web ne peut pas lire l'app Santé : le chiffre se recopie à la main, onglet Activité.

- Le bon chiffre est **Énergie active** (l'anneau Bouger de l'app Forme). Il ne contient pas l'énergie au repos, que l'appli compte déjà, et il tient compte des pas, de la distance et des étages montés. Un avertissement s'affiche si le chiffre dépasse la dépense de repos : c'est sans doute l'autre ligne.
- Il est complet le soir. Le champ « Hier » permet de corriger la veille. Tapé juste après minuit, il va à la journée encore à l'écran.
- Sans montre, l'iPhone ne voit pas la salle : elle se coche à part. Avec une Apple Watch, les séances seraient comptées deux fois, il faudrait revoir le calcul.
- Les journées notées en kilomètres avant le 31/12/2026 restent comptées avec l'ancienne formule (marche à 5 km/h, 3,8 MET).

## Salle

Onglet Activité, carte **Salle** : tous les exercices, groupés par muscle (Pecs, Dos, Épaules, Jambes). Toucher un exercice le coche et ouvre le choix du nombre de séries, de 1 à 4 ; le nombre habituel (`exercices` dans `donnees/activite.json`) est déjà pris. Retoucher le nom décoche ; « Tout décocher » efface la journée. Le total affiche le nombre d'exercices, de séries, la durée estimée et les kcal ajoutées.

- Toutes les séries vont à l'échec. Dépense ajoutée = séries × 0,12 kcal × poids (`kcal_par_kg_et_par_serie`), soit 10 kcal par série à 85 kg. La valeur est le milieu des mesures faites en laboratoire (études dans `sources`) : elle comprend l'effort, la récupération entre les séries et la dépense qui continue après la séance. Une hausse le lendemain n'est pas comptée, les études se contredisent.
- Durée affichée = séries × (1 + 4) min : une hypothèse, sans effet sur les calories.
- Le nombre choisi est gardé avec la journée (`activite.series`). Une journée enregistrée avant le 01/01/2027 n'en a pas : elle compte le nombre habituel.
- Ajouter un exercice : une entrée `{ "id", "nom", "groupe", "series" }` dans `exercices`, puis `npm test` et changer `VERSION`.
- Les journées enregistrées avec l'ancien format (un module `seance`) restent comptées grâce à `seances_anciennes`, avec la même formule.

## Vraie dépense

Onglet Poids, carte **Ta vraie dépense** (`vraieDepense` dans `calculs.js`, valeurs et sources dans `vraie_depense` de `donnees/activite.json`) : la dépense déduite des repas notés et de la balance, comparée à l'estimation de l'appli sur les mêmes jours.

- Dépense = kcal mangées − variation du poids × 7 700 kcal par kg. À chaque pesée, on calcule la dépense cumulée depuis la première ; la pente de la droite des moindres carrés donne la dépense par jour.
- Période : jusqu'à 8 semaines avant la dernière pesée, 4 au minimum, avec au moins 80 % de jours notés. Un jour non noté, ou sous 800 kcal (sans doute incomplet), compte comme la moyenne des autres.
- Marge à 95 % : 0,5 kg d'eau d'une pesée à l'autre (ou plus, si tes pesées bougent plus) et 1 750 kcal d'incertitude sur la valeur d'un kilo. Avec une pesée par semaine : environ ± 370 à 430 kcal après 4 semaines, ± 190 à 240 après 8.
- L'estimation de la dépense du jour n'est pas corrigée toute seule.

## Bilan de la semaine et export

Onglet Bilan → **Semaine** : le verdict (déficit ou surplus total, solde moyen par jour, évolution du poids), les **repères santé** (moyenne par jour, rangée en « À remonter » et « À baisser »), une ligne par jour du lundi au dimanche (kcal mangées, dépense estimée, solde, protéines), puis la moyenne de chaque indicateur. Les flèches montrent les semaines précédentes.

- Seuls comptent les jours **remplis** (au moins un aliment : l'eau seule ne compte pas) dont la dépense est connue (une pesée à cette date ou avant). Les jours non remplis, à venir ou sans pesée sont affichés mais pas comptés.
- **Pesée une fois par semaine, le lundi matin** (un rappel s'affiche le lundi tant que la pesée n'est pas faite). Elle sert à la dépense de toute la semaine. L'évolution du poids d'une semaine va de la dernière pesée au lundi ou avant jusqu'à la première pesée du lundi suivant ou après ; avant celle-ci, le bilan affiche « Résultat à la pesée de lundi prochain ».
- Les repères santé portent sur les jours terminés et remplis, sans aujourd'hui. Ils jugent l'assiette, pas la santé : seuls une prise de sang et un médecin confirment un manque.
- Les jours passés viennent de l'archive faite à minuit. Les copies faites par une remise à zéro manuelle ne comptent pas. Aujourd'hui vient de la journée en cours.
- La dépense est une estimation (Cunningham × facteur sédentaire FAO + énergie active de l'app Santé + salle) ; la masse grasse utilisée est le réglage actuel pour tous les jours.
- Les calculs gardent les valeurs complètes, seul l'affichage est arrondi : additionner les jours à la main peut donner 1 à 3 kcal d'écart avec le total.

**Exporter la semaine (Excel)** crée `bilan-semaine-AAAA-MM-JJ.csv` (date du lundi) : UTF-8 avec BOM, séparateur `;`, virgule décimale, pour s'ouvrir directement dans Excel en français. Sur l'iPhone, le menu de partage s'ouvre : « Enregistrer dans Fichiers », Excel ou Numbers. Ailleurs, le fichier est téléchargé. Le dimanche, le Bilan de la semaine le rappelle.

## Mettre à jour le site

Après toute modification (code ou `donnees/*.json`) : `npm test`, puis changer `VERSION` dans `sw.js`, sinon le téléphone garde l'ancienne version en cache. Publier ensuite les fichiers du site (sans `sources/`, `node_modules/`, `outils/captures/`, déjà exclus par `.gitignore`).

## Sources des valeurs nutritionnelles

- ANSES, table de composition nutritionnelle des aliments **Ciqual 2025**, [10.5281/zenodo.17550133](https://doi.org/10.5281/zenodo.17550133), licence CC BY 4.0.
- Max Rubner-Institut (2025) : **Bundeslebensmittelschlüssel (BLS), Version 4.0**, Deutsche Nährstoffdatenbank, Karlsruhe, [10.25826/Data20251217-134202-0](https://doi.org/10.25826/Data20251217-134202-0), licence CC BY 4.0. Modification : acides gras ramenés aux lipides de l'aliment.
- DTU Fødevareinstituttet, table danoise : [vitamine B8 des huiles](https://fcdb.fooddata.dk/food/11/1467).
- Étiquettes et fiches produit des marques, contrôle sanitaire de l'eau du robinet ([Hub'Eau](https://hubeau.eaufrance.fr/page/api-qualite-eau-potable)) : l'adresse est dans `donnees/foods.json`.
