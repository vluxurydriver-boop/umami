// Transforme un relevé Amazon Partenaires (tableaux lus sur la page Gains) en ventes pour Umami.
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
import { dossierDonnees, envoyer } from "./envoi.mjs";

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
const actif = (l) => (l.clics ?? 0) > 0 || (l.commandes ?? 0) > 0 || (l.gains ?? 0) > 0;

export function ventesAmazon(releve) {
  const borne = limite(releve.date);
  const garder = (l) => l.date <= borne && actif(l);
  // Un gain masqué ou illisible ne part pas : le jour repartira quand Amazon l'affichera.
  const jours = lireTableau(releve.tout).filter((l) => garder(l) && l.gains !== null).map((l) => ({
    id: `amazon:${l.date}:tous`,
    date: l.date,
    nom: "amazon-jour",
    chemin: "/amazon",
    montant: l.gains,
    devise: "EUR",
    details: sansVide({ code: "tous", clics: l.clics, commandes: l.commandes, expedies: l.expedies }),
  }));
  // Détail par code sans revenu : le total du jour le porte déjà, on ne compte pas deux fois.
  const codes = Object.entries(releve.codes ?? {}).flatMap(([code, tableau]) =>
    lireTableau(tableau).filter((l) => garder(l) && l.gains !== null).map((l) => ({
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

if (lanceDirectement(import.meta.url)) {
  const releve = JSON.parse(readFileSync(process.argv[2], "utf8"));
  console.log(JSON.stringify(await envoyer(ventesAmazon(releve), { journal: join(dossierDonnees, "envoyes-amazon.json") })));
}
