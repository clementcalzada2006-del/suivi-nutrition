"""Outil des valeurs nutritionnelles : remplit et vérifie donnees/foods.json depuis les tables officielles.

Toutes les valeurs viennent des fichiers officiels (sources/ciqual-2025/ et sources/bls/), jamais d'une saisie.
Bibliothèque standard seulement. Lancer avec : python3 -I outils/ciqual.py <commande>

D'où vient la teneur d'un nutriment, dans l'ordre :
  1. étiquette ou analyse (source « etiquette » ou « analyse ») : écrite à la main dans foods.json, jamais écrasée ;
  2. « voisins »: {nutriment: [{code, nom, part}]} : autre entrée Ciqual, choisie pour ce seul nutriment (la raison est
     dans « notes ») ;
  3. « graisses »: [{code, nom, part}] : huiles, graines et farines de la recette, pour les acides gras d'un pain
     ou d'un plat (les parts n'ont pas à faire 1) ;
  4. « ciqual »: {code, nom}, ou « ciqual_melange »: [{code, nom, part}] ;
  5. « bls »: [{code, nom, part}] : table allemande BLS 4.0, seulement si Ciqual n'a pas de chiffre : « - », nutriment
     absent de la table, ou « < x » quand le BLS donne moins que x. « bls_pour »: [nutriments] la prend aussi quand elle
     dépasse le « < x » de Ciqual (la raison est dans « notes »).
Chaque teneur vaut Σ part × teneur ; « traces » et « < x » comptent 0 ; une composante absente (« - ») donne null.
Les acides gras du BLS ou d'un voisin sont ramenés aux lipides de l'entrée Ciqual.
Produits étiquetés : si les lipides viennent de l'étiquette et que l'entrée Ciqual a des lipides > 0, l'aliment
reçoit « lipides_ciqual » et « facteur_acides_gras » = lipides de l'étiquette / lipides Ciqual (l'appli multiplie
les acides gras par ce facteur).
Familles d'aliments (groupe « aliments ») : « famille »: {cle: part de l'aliment qui compte}.

Commandes :
  remplir          lit les teneurs dans les tables et remplit aliments[].valeurs
  verifier [FICHIER] contrôle exhaustif (code de sortie 1 au moindre écart) + rapport
  manquants        nutriments sans valeur (null) ou en traces, par aliment
  chercher MOTIF   recherche dans les noms Ciqual (sans accents ni casse)
"""

import json
from fractions import Fraction
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

RACINE = Path(__file__).resolve().parent.parent
DOSSIER = RACINE / "sources" / "ciqual-2025"
FICHIER_ALIM = DOSSIER / "alim_2025_11_03.xml"
FICHIER_COMPO = DOSSIER / "compo_2025_11_03.xml"
FICHIER_CONST = DOSSIER / "const_2025_11_03.xml"
FOODS = RACINE / "donnees" / "foods.json"
REFERENCES = RACINE / "donnees" / "references.json"
RAPPORT = RACINE / "outils" / "rapport-verification.txt"
DATE_TABLE = "2025-11-03"
FICHIER_BLS = RACINE / "sources" / "bls" / "bls-4.0-extraits.json"
DATE_BLS = "2025-12-17"

# Valeurs qui ne viennent pas des tables : jamais écrasées par « remplir », jamais comparées.
HORS_TABLE = ("etiquette", "analyse")

# Constituants lus directement dans le XML pour les contrôles de cohérence (certains ne sont plus suivis par l'appli).
CONST_COHERENCE = {
    "energie": 328, "proteines": 25003, "glucides": 31000, "lipides": 40000, "fibres": 34100,
    "ags": 40302, "agmi": 40303, "agpi": 40304,
    "ala": 41833, "epa": 42053, "dha": 42263, "linoleique": 41826, "arachidonique": 42046,
}

# Unité de l'appli -> suffixe attendu dans const_nom_fr.
SUFFIXES = {"g": "(g/100 g)", "mg": "(mg/100 g)", "µg": "(µg/100 g)", "kcal": "(kcal/100 g)"}
GRAMMES = {"g": 1, "mg": 1e-3, "µg": 1e-6}

# Nutriment de l'appli -> nom dans la table allemande (qui n'a pas le sélénium). Vitamine A en équivalents rétinol,
# comme le constituant 51104 de Ciqual.
BLS = {
    "sucres": "Zucker (Mono- und Disaccharide), gesamt", "fibres": "Ballaststoffe, gesamt", "ags": "Fettsäuren, gesättigt, gesamt", "eau": "Wasser",
    "oleique": "Fettsäure C18:1 n-9 cis (Ölsäure)", "linoleique": "Fettsäure C18:2 n-6 cis, cis (Linolsäure)",
    "arachidonique": "Fettsäure C20:4 n-6 all-cis (Arachidonsäure)", "ala": "Fettsäure C18:3 n-3 all-cis (Alpha-Linolensäure)",
    "epa": "Fettsäure C20:5 n-3 all-cis (Eicosapentaensäure)", "dha": "Fettsäure C22:6 n-3 all-cis (Docosahexaensäure)",
    "vitA": "Vitamin A, Retinol-Äquivalent (RE)", "vitB1": "Vitamin B1 (Thiamin)", "vitB2": "Vitamin B2 (Riboflavin)", "vitB3": "Niacin",
    "vitB5": "Pantothensäure", "vitB6": "Vitamin B6", "vitB8": "Biotin", "vitB9": "Folat-Äquivalent", "vitB12": "Vitamin B12 (Cobalamine)",
    "vitC": "Vitamin C", "vitD": "Vitamin D", "vitE": "Vitamin E (Alpha-Tocopherol)", "vitK1": "Vitamin K1 (Phyllochinon)", "vitK2": "Vitamin K2 (Menachinone)",
    "fer": "Eisen", "calcium": "Calcium", "magnesium": "Magnesium", "potassium": "Kalium", "sodium": "Natrium", "zinc": "Zink",
    "phosphore": "Phosphor", "manganese": "Mangan", "cuivre": "Kupfer", "iode": "Iodid",
}


# ---------- Lecture des XML ----------

def texte(el, balise):
    """Texte d'une balise enfant, sans les espaces de bord (le XML en met partout)."""
    t = el.findtext(balise)
    return t.strip() if t is not None else ""


def lire_aliments():
    """{code: nom_fr} pour tous les aliments de la table."""
    return {int(texte(a, "alim_code")): texte(a, "alim_nom_fr") for a in ET.parse(FICHIER_ALIM).getroot().iter("ALIM")}


def lire_constituants():
    """{code: nom_fr} pour les 74 constituants."""
    return {int(texte(c, "const_code")): texte(c, "const_nom_fr") for c in ET.parse(FICHIER_CONST).getroot().iter("CONST")}


def lire_compo(codes_alim):
    """{(code_aliment, code_constituant): teneur brute} pour les aliments demandés (lecture en flux, 69 Mo)."""
    compo = {}
    for _, el in ET.iterparse(FICHIER_COMPO, events=("end",)):
        if el.tag != "COMPO":
            continue
        a = int(texte(el, "alim_code"))
        if codes_alim is None or a in codes_alim:
            cle = (a, int(texte(el, "const_code")))
            if cle in compo:
                raise ValueError(f"ligne COMPO en double : aliment {cle[0]}, constituant {cle[1]}")
            compo[cle] = texte(el, "teneur")
        el.clear()
    return compo


def interpreter(brut):
    """Teneur brute du XML -> (valeur, trace). « traces » et « < x » -> 0 signalé ; « - » ou absent -> None."""
    if brut is None or brut == "" or brut == "-":
        return None, False
    if brut.lower() == "traces" or brut.startswith("<"):
        return 0, True
    try:
        v = float(brut.replace(",", "."))
    except ValueError:
        raise ValueError(f"teneur illisible : {brut!r}")
    return (int(v) if v.is_integer() else v), False


def constituant_utilise(nutriment, code_alim, compo):
    """Constituant à lire : le premier de la liste qui a une valeur, sinon le dernier (cas de vitB9 : 56702 puis 56700).
    None si le nutriment n'existe pas dans la table (liste vide)."""
    if not nutriment["ciqual"]:
        return None
    for c in nutriment["ciqual"]:
        if interpreter(compo.get((code_alim, c)))[0] is not None:
            return c
    return nutriment["ciqual"][-1]


# ---------- Teneur d'un aliment ----------

ACIDES_GRAS = ("oleique", "linoleique", "arachidonique", "ala", "epa", "dha")


def entrees(al, cle):
    """Entrées Ciqual à combiner pour ce nutriment."""
    if cle in al.get("voisins", {}):
        return al["voisins"][cle]
    if cle in ACIDES_GRAS and "graisses" in al:
        return al["graisses"]
    return al.get("ciqual_melange") or [{**al["ciqual"], "part": 1}]


def toutes_entrees(al):
    """Toutes les entrées Ciqual citées par un aliment."""
    return ([al["ciqual"]] if "ciqual" in al else al["ciqual_melange"]) + al.get("graisses", []) + [c for v in al.get("voisins", {}).values() for c in v]


def texte_part(part):
    """1/3, 7/10, 1 ; sinon en pourcentage : 3,6 %."""
    f = Fraction(part).limit_denominator(10)
    if abs(float(f) - part) > 1e-9:
        return f"{part * 100:.4g} %".replace(".", ",")
    return f"{f.numerator}/{f.denominator}" if f.denominator > 1 else str(f.numerator)


def aux_lipides(al, cle, v, brut, lip_source, compo):
    """(teneur, texte) d'un acide gras lu dans une autre entrée, ramené aux lipides de l'entrée Ciqual de l'aliment."""
    lip = lipides_table(al, compo)[0]
    if not v or cle not in (*ACIDES_GRAS, "ags") or not lip or not lip_source:
        return v, brut
    return v * lip / lip_source, brut + f"{' ;' if ':' in brut else ''} × {lip:.4g} / {lip_source:.4g} (lipides)".replace(".", ",")


def valeur_ciqual(al, nut, compo):
    """(teneur Ciqual complète, plus grande valeur compatible avec elle : « < x » compte alors x)."""
    parts = entrees(al, nut["cle"])
    v, plafond, trace, nul, consts, morceaux = 0.0, 0.0, False, False, [], []
    for c in parts:
        const = constituant_utilise(nut, c["code"], compo)
        brut = compo.get((c["code"], const))
        vc, tr = interpreter(brut)
        consts.append(const)
        morceaux.append(f"{texte_part(c['part'])} × {brut if brut is not None else 'absent'} ({c['code']})")
        if vc is None:
            nul = True
            continue
        v += c["part"] * vc
        plafond += c["part"] * (float(brut[1:].replace(",", ".")) if brut.startswith("<") else vc)
        trace = trace or tr
    voisin = nut["cle"] in al.get("voisins", {})
    lip_voisin = sum(c["part"] * (interpreter(compo.get((c["code"], 40000)))[0] or 0) for c in parts) if voisin else 0
    commun = {"unite": nut["unite"], "source": "estime" if voisin else al["source_valeurs"]}
    if len(parts) == 1:
        vc, brut = aux_lipides(al, nut["cle"], vc, brut if brut is not None else "absent", lip_voisin, compo)
        return {"v": vc, "brut": brut, **commun, "code": parts[0]["code"], "const": const, "date": DATE_TABLE, "trace": tr}, plafond
    prefixe = "recette : " if parts is al.get("graisses") else "moyenne : "
    v, brut = aux_lipides(al, nut["cle"], v, prefixe + " + ".join(morceaux), lip_voisin, compo)
    return {"v": None if nul else v, "brut": brut, **commun, "codes": [c["code"] for c in parts], "consts": consts,
            "date": DATE_TABLE, "trace": trace and not nul}, plafond


def valeur_bls(al, nut, compo, bls):
    """Teneur complète dans la table allemande, ou None si elle n'en donne pas."""
    parts, nom = al.get("bls", []), BLS.get(nut["cle"])
    if not parts or not nom:
        return None

    def lire(code, nom, unite):
        brut, u = bls[code]["valeurs"][nom][:2]
        if brut in ("-", ""):
            return None, "-"
        if brut == "TR" or brut.startswith("<"):
            return 0, "traces"
        return round(float(brut) * GRAMMES[u] / GRAMMES[unite], 9), brut.replace(".", ",") + ("" if u == unite else f" {u}")

    lus = [lire(c["code"], nom, nut["unite"]) for c in parts]
    if any(v is None for v, _ in lus):
        return None
    v = sum(c["part"] * x for c, (x, _) in zip(parts, lus))
    brut = lus[0][1] if len(parts) == 1 else "moyenne : " + " + ".join(f"{texte_part(c['part'])} × {b} ({c['code']})" for c, (_, b) in zip(parts, lus))
    v, brut = aux_lipides(al, nut["cle"], v, brut, sum(c["part"] * (lire(c["code"], "Fett", "g")[0] or 0) for c in parts), compo)
    return {"v": v, "brut": brut, "unite": nut["unite"], "source": "bls", "codes": [c["code"] for c in parts], "date": DATE_BLS, "trace": any(b == "traces" for _, b in lus)}


def mesure(al, nut, compo, bls):
    """Teneur complète à écrire dans foods.json (hors étiquettes et analyses) : règles en tête de ce fichier."""
    cle = nut["cle"]
    if nut["groupe"] == "aliments":
        v = round(100 * al.get("famille", {}).get(cle, 0), 9)
        return {"v": v, "brut": str(v).replace(".", ","), "unite": nut["unite"], "source": "famille", "trace": False}
    c, plafond = valeur_ciqual(al, nut, compo)
    b = valeur_bls(al, nut, compo, bls)
    if b and (c["v"] is None or cle in al.get("bls_pour", []) or (c["trace"] and c["v"] == 0 < b["v"] <= plafond)):
        return b
    return c


def lipides_table(al, compo):
    """(lipides g/100 g, trace) de l'entrée Ciqual, du mélange ou des graisses ; trace = une valeur « traces » ou « < x » entre en jeu."""
    parts = al.get("graisses") or al.get("ciqual_melange") or [{**al["ciqual"], "part": 1}]
    lus = [interpreter(compo.get((c["code"], 40000))) for c in parts]
    if any(v is None for v, _ in lus):
        return None, False
    return sum(c["part"] * v for c, (v, _) in zip(parts, lus)), any(tr for _, tr in lus)


def facteur_attendu(al, compo):
    """(lipides_ciqual, facteur_acides_gras) attendus, ou None : lipides hors étiquette, ou valeur non mesurée
    (« < x », « traces », « ≈ 0 », 0) d'un côté ou de l'autre, où un rapport n'a pas de sens."""
    lip = al.get("valeurs", {}).get("lipides", {})
    if lip.get("source") != "etiquette" or not lip.get("v") or lip.get("trace"):
        return None
    lc, trace = lipides_table(al, compo)
    if not lc or lc <= 0 or trace:
        return None
    return lc, lip["v"] / lc


# ---------- Fichiers JSON ----------

def charger(chemin):
    return json.loads(chemin.read_text(encoding="utf-8"))


def tables(foods):
    """(teneurs Ciqual des entrées citées, table allemande)."""
    return lire_compo({c["code"] for a in foods["aliments"] for c in toutes_entrees(a)}), charger(FICHIER_BLS)


def ecrire_foods(donnees):
    FOODS.write_text(json.dumps(donnees, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def sans_accents(s):
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


# ---------- Commandes ----------

def remplir():
    foods = charger(FOODS)
    compo, bls = tables(foods)
    for al in foods["aliments"]:
        saisies = {k: x for k, x in al.get("valeurs", {}).items() if x.get("source") in HORS_TABLE}
        al["valeurs"] = {nut["cle"]: saisies.get(nut["cle"]) or mesure(al, nut, compo, bls) for nut in foods["nutriments"]}
        # Acides gras d'un produit étiqueté : facteur lipides de l'étiquette / lipides Ciqual.
        al.pop("lipides_ciqual", None)
        al.pop("facteur_acides_gras", None)
        f = facteur_attendu(al, compo)
        if f:
            al["lipides_ciqual"], al["facteur_acides_gras"] = f
    ecrire_foods(foods)
    print(f"{len(foods['nutriments'])} nutriments écrits pour {len(foods['aliments'])} aliments.")


def controles_coherence(valeurs):
    """Contrôles de cohérence d'un aliment : liste de (nom, ok, détail). ok = None si ignoré (valeur manquante)."""
    def v(c):
        return valeurs.get(c, {}).get("v")

    res = []
    p, g, l, f, e = v("proteines"), v("glucides"), v("lipides"), v("fibres"), v("energie")
    if None in (p, g, l, f, e):
        res.append(("énergie", None, "ignoré : valeur manquante"))
    else:
        calc = 4 * p + 4 * g + 9 * l + 2 * f
        ecart = abs(e - calc) / e if e else 0
        res.append(("énergie", ecart <= 0.10, f"{e} kcal déclarées, {calc:.1f} calculées (écart {ecart * 100:.1f} %)"))
    ags, agmi, agpi = v("ags"), v("agmi"), v("agpi")
    if None in (ags, agmi, agpi, l):
        res.append(("acides gras", None, "ignoré : valeur manquante"))
    else:
        s = ags + agmi + agpi
        res.append(("acides gras", s <= l + 1e-9, f"saturés + mono + poly = {s:.3f} g, lipides = {l} g"))
    om = [v(c) for c in ("ala", "epa", "dha", "linoleique", "arachidonique")]
    if None in om or agpi is None:
        res.append(("oméga", None, "ignoré : valeur manquante"))
    else:
        s = sum(om)
        res.append(("oméga", s <= agpi + 1e-9, f"oméga 3 + oméga 6 = {s:.4f} g, polyinsaturés = {agpi} g"))
    return res


def verifier(chemin=None):
    """chemin : autre fichier foods.json à contrôler (tests) ; le rapport n'est alors pas écrit."""
    foods = charger(Path(chemin) if chemin else FOODS)
    refs = charger(REFERENCES)
    alims = lire_aliments()
    consts = lire_constituants()
    compo, bls = tables(foods)
    ecarts, avert, lignes = [], [], []
    n_verif = 0
    nuts = {n["cle"]: n for n in foods["nutriments"]}

    # Unités et existence des constituants déclarés.
    for nut in foods["nutriments"]:
        for c in nut["ciqual"]:
            if c not in consts:
                ecarts.append(f"nutriment {nut['cle']} : constituant {c} absent de la table")
            elif not consts[c].endswith(SUFFIXES[nut["unite"]]):
                ecarts.append(f"nutriment {nut['cle']} : unité {nut['unite']} incompatible avec « {consts[c]} »")

    # Références <-> nutriments.
    cles_ref = set(refs["nutriments"])
    for c in sorted(cles_ref - set(nuts)):
        ecarts.append(f"references.json : clé {c} sans nutriment dans foods.json")
    for c in sorted(set(nuts) - cles_ref):
        ecarts.append(f"foods.json : nutriment {c} sans clé dans references.json")

    for al in foods["aliments"]:
        # Facteur des acides gras (produits étiquetés).
        f = facteur_attendu(al, compo)
        if f is None and ("lipides_ciqual" in al or "facteur_acides_gras" in al):
            ecarts.append(f"{al['id']} : lipides_ciqual / facteur_acides_gras présents sans lipides d'étiquette ni lipides Ciqual > 0")
        elif f is not None and (al.get("lipides_ciqual") != f[0] or al.get("facteur_acides_gras") != f[1]):
            ecarts.append(f"{al['id']} : facteur des acides gras {al.get('facteur_acides_gras')!r} (lipides Ciqual {al.get('lipides_ciqual')!r}) au lieu de {f[1]!r} ({f[0]!r})")
        # Codes, noms officiels et parts.
        for c in toutes_entrees(al):
            if c["code"] not in alims:
                ecarts.append(f"{al['id']} : code Ciqual {c['code']} introuvable")
            elif c["nom"] != alims[c["code"]]:
                ecarts.append(f"{al['id']} : nom « {c['nom']} » ≠ nom officiel « {alims[c['code']]} »")
        for c in al.get("bls", []):
            if c["code"] not in bls or c["nom"] != bls[c["code"]]["nom"]:
                ecarts.append(f"{al['id']} : code ou nom absent de la table allemande : {c['code']} « {c['nom']} »")
        for parts in filter(None, (al.get("ciqual_melange"), al.get("bls"), *al.get("voisins", {}).values())):
            if abs(sum(c["part"] for c in parts) - 1) > 1e-9:
                ecarts.append(f"{al['id']} : somme des parts = {sum(c['part'] for c in parts)!r} au lieu de 1")
        # Chaque valeur est recalculée depuis les tables.
        for cle in sorted(set(al.get("valeurs", {})) - set(nuts)):
            ecarts.append(f"{al['id']} : valeurs contient {cle}, qui n'est pas un nutriment suivi")
        for cle, nut in nuts.items():
            val = al.get("valeurs", {}).get(cle)
            if val is None:
                ecarts.append(f"{al['id']} : nutriment {cle} absent de valeurs")
                continue
            if val.get("unite") != nut["unite"]:
                ecarts.append(f"{al['id']} {cle} : unité {val.get('unite')} ≠ {nut['unite']}")
            if val.get("source") in HORS_TABLE:
                continue  # contrôlé par la relecture des étiquettes, pas par la table
            n_verif += 1
            attendu = mesure(al, nut, compo, bls)
            for k in sorted(set(val) | set(attendu)):
                if val.get(k, "rien") != attendu.get(k, "rien"):
                    ecarts.append(f"{al['id']} {cle} : {k} = {val.get(k)!r}, table : {attendu.get(k)!r}")
        # Cohérence de l'entrée Ciqual elle-même.
        entree = {k: al[k] for k in ("ciqual", "ciqual_melange") if k in al} | {"source_valeurs": "ciqual"}
        xml = {k: valeur_ciqual(entree, {"cle": k, "unite": "", "ciqual": [c]}, compo)[0] for k, c in CONST_COHERENCE.items()}
        for nom_c, ok, detail in controles_coherence(xml):
            if ok is None:
                avert.append(f"{al['id']} : contrôle {nom_c} {detail}")
            elif not ok:
                avert.append(f"{al['id']} : contrôle {nom_c} en écart : {detail}")
        # Valeurs retenues : des acides gras loin de leur total trahissent un autre échantillon, plus gras ou plus maigre.
        if "graisses" not in al:
            for nom_c, cles, total in (("oméga 9", ["oleique"], "agmi"), ("oméga 3 et 6", ["linoleique", "arachidonique", "ala", "epa", "dha"], "agpi")):
                s, t = sum(al["valeurs"].get(k, {}).get("v") or 0 for k in cles), xml[total]["v"]
                if t and t >= 0.1 and s < t / 2:
                    avert.append(f"{al['id']} : {nom_c} = {s:.3g} g sur {t:.3g} g dans la table (autre échantillon ?)")

    lignes.append(f"Vérification de donnees/foods.json : Ciqual 2025 ({DATE_TABLE}) et BLS 4.0 ({DATE_BLS})")
    lignes.append(f"Aliments : {len(foods['aliments'])} ; nutriments suivis : {len(nuts)}")
    lignes.append(f"Valeurs recalculées depuis les tables : {n_verif}")
    lignes.append(f"Écarts : {len(ecarts)}")
    lignes += ["  " + e for e in ecarts]
    lignes.append(f"Avertissements de cohérence : {len(avert)}")
    lignes += ["  " + a for a in avert]
    sortie = "\n".join(lignes)
    print(sortie)
    if not chemin:
        RAPPORT.write_text(sortie + "\n", encoding="utf-8")
        print(f"Rapport écrit dans {RAPPORT.relative_to(RACINE)}")
    sys.exit(1 if ecarts else 0)


def manquants():
    foods = charger(FOODS)
    for al in foods["aliments"]:
        nuls = [n["cle"] for n in foods["nutriments"] if al["valeurs"].get(n["cle"], {}).get("v") is None]
        traces = [n["cle"] for n in foods["nutriments"] if al["valeurs"].get(n["cle"], {}).get("trace")]
        print(al["nom"])
        print(f"  sans valeur ({len(nuls)}) : {', '.join(nuls) or 'aucun'}")
        print(f"  traces ({len(traces)}) : {', '.join(traces) or 'aucun'}")


def chercher(motif):
    alims = lire_aliments()
    m = sans_accents(motif)
    trouves = {c: n for c, n in alims.items() if m in sans_accents(n)}
    compo = lire_compo(set(trouves))
    print(f"{len(trouves)} aliment(s) pour « {motif} » (kcal, protéines, glucides, lipides pour 100 g)")
    for c, n in sorted(trouves.items(), key=lambda x: x[1]):
        cols = [compo.get((c, k), "absent") for k in (328, 25003, 31000, 40000)]
        print(f"{c:>6}  {n}  |  {cols[0]} kcal  P {cols[1]}  G {cols[2]}  L {cols[3]}")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "remplir":
        remplir()
    elif cmd == "verifier":
        verifier(sys.argv[2] if len(sys.argv) > 2 else None)
    elif cmd == "manquants":
        manquants()
    elif cmd == "chercher" and len(sys.argv) > 2:
        chercher(" ".join(sys.argv[2:]))
    else:
        print(__doc__)
        sys.exit(2)
