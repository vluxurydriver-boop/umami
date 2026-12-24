// Transforme un relevé Amazon Partenaires (tableaux lus sur la page Gains) en ventes pour PostHog.
// Usage : node ventes/amazon.mjs <releve-amazon.json>
//
// releve-amazon.json (écrit chaque matin par ventes/amazon_lecteur.mjs, ou à la main avec le skill releve-amazon) :
// {
//   "date": "2026-11-26",
//   "tout":  { "entete": ["Date", "Clics", …], "lignes": [["2026-11-25", "3", …]] },
//   "codes": { "gtainside01-21": { "entete": […], "lignes": […] } }
// }
// Amazon corrige ses chiffres 1 à 2 jours : seuls les jours d'avant-hier et plus anciens partent.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lanceDirectement } from "./lance_directement.mjs";
import { dossierDonnees, envoyerNouveautes } from "./envoi.mjs";

const DELAI_JOURS = 2;
const COLONNES = { date: "Date", clics: "Clics", commandes: "Articles commandés", expedies: "Articles expédiés nets", gains: "Total des revenus" };

export function nombre(texte) {
  const t = String(texte ?? "").replace(/[€~\s  ]/g, "").replace(",", ".");
  if (t === "" || t === "-") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function lireTableau({ entete, lignes }) {
  const rang = Object.fromEntries(Object.entries(COLONNES).map(([cle, titre]) => [cle, entete.indexOf(titre)]));
  const manquante = Object.entries(rang).find(([, i]) => i < 0);
  if (manquante) throw new Error(`Colonne Amazon introuvable : ${COLONNES[manquante[0]]}`);
  return lignes
    .filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l[rang.date]))
    .map((l) => ({
      date: l[rang.date],
      clics: nombre(l[rang.clics]),
      commandes: nombre(l[rang.commandes]),
      expedies: nombre(l[rang.expedies]),
      gains: nombre(l[rang.gains]),
    }));
}

function limite(dateReleve) {
  const [a, m, j] = dateReleve.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j - DELAI_JOURS)).toISOString().slice(0, 10);
}

const sansVide = (objet) => Object.fromEntries(Object.entries(objet).filter(([, v]) => v !== null));
const CHIFFRES = ["clics", "commandes", "expedies", "gains"];
// Un retour (gain ou expédiés négatifs) compte, même un jour sans clic ni commande.
const actif = (l) => CHIFFRES.some((c) => l[c]);
// Au centime : en JavaScript, 0,45 − 0,30 donne 0,15000000000000002.
const ecart = (a, b) => Math.round((a - b) * 100) / 100;

// Un jour part une fois, en entier. Si Amazon en masque des chiffres, les autres partent sans attendre ; chaque chiffre
// qui s'affiche ensuite fait partir l'écart, en plus ou en moins : la page de suivi additionne les envois d'un même jour.
// L'identifiant d'un envoi incomplet porte ce qui est déjà compté (« …:tous:partiel@5/1// », vide = pas encore affiché).
function jourAmazon(l, dejaEnvoyes) {
  const id = `amazon:${l.date}:tous`;
  const dernier = dejaEnvoyes.findLast((i) => i.startsWith(`${id}:partiel@`));
  // Un champ absent (identifiant retouché à la main) compte comme pas encore affiché.
  const champs = dernier ? dernier.split("@")[1].split("/") : [];
  const comptes = CHIFFRES.map((_, i) => nombre(champs[i]));
  const connus = CHIFFRES.map((c, i) => l[c] ?? comptes[i]);
  const complet = !connus.includes(null);
  const nouveau = connus.some((n, i) => n !== null && comptes[i] === null);
  if (!dernier && !actif(l)) return [];
  if (!complet && (!nouveau || dejaEnvoyes.includes(id))) return [];
  const [clics, commandes, expedies, gains] = connus.map((n, i) => (n === null ? null : ecart(n, comptes[i] ?? 0)));
  return [{
    id: complet ? id : `${id}:partiel@${connus.map((n) => n ?? "").join("/")}`,
    date: l.date,
    nom: "amazon-jour",
    chemin: "/amazon",
    montant: gains,
    devise: "EUR",
    details: sansVide({ code: "tous", clics, commandes, expedies }),
  }];
}

export function ventesAmazon(releve, dejaEnvoyes = []) {
  const borne = limite(releve.date);
  const jours = lireTableau(releve.tout).filter((l) => l.date <= borne).flatMap((l) => jourAmazon(l, dejaEnvoyes));
  // Détail par code sans revenu : le total du jour le porte déjà, on ne compte pas deux fois. Il attend le gain.
  const codes = Object.entries(releve.codes ?? {}).flatMap(([code, tableau]) =>
    lireTableau(tableau).filter((l) => l.date <= borne && actif(l) && l.gains !== null).map((l) => ({
      id: `amazon:${l.date}:${code}`,
      date: l.date,
      nom: "amazon-code",
      chemin: `/amazon/${code}`,
      montant: null,
      devise: "EUR",
      details: sansVide({ code, clics: l.clics, commandes: l.commandes, expedies: l.expedies, gains: l.gains }),
    })),
  );
  return [...jours, ...codes];
}

/** Envoie un relevé à PostHog : ce qui part dépend de ce qu'il a déjà reçu. */
export const envoyerAmazon = (releve, journal, options) =>
  envoyerNouveautes((dejaEnvoyes) => ventesAmazon(releve, dejaEnvoyes), journal, options);

if (lanceDirectement(import.meta.url)) {
  const releve = JSON.parse(readFileSync(process.argv[2], "utf8"));
  await envoyerAmazon(releve, join(dossierDonnees, "envoyes-amazon-posthog.json"));
}
