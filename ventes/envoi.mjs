// Envoie des ventes au site « Ventes » d'Umami (stats.vllvapps.fr) et à PostHog, sans doublon.
// Ni l'un ni l'autre ne dédoublonne sûrement : un journal local par source et par destination garde l'identifiant de chaque envoi.
//
// Usage :
//   node ventes/envoi.mjs assets <ventes.csv>   ventes d'assets (fichier du relevé Asset Company),
//     plus les compteurs (vues, téléchargements…) de compteurs-historique.csv, dans le même dossier
//
// Vente : { id, date: "AAAA-MM-JJ", nom, chemin, montant (nombre, ou null = sans revenu), devise, details: {…} }
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { lanceDirectement } from "./lance_directement.mjs";
import { posterPosthog } from "./posthog.mjs";

export const SITE_VENTES = "4c4e48f6-28a1-4065-93d1-226302899766";
const ADRESSE = "https://stats.vllvapps.fr/api/send";
const HOTE = "ventes.vllvapps.fr";
// Umami écarte les robots : on se présente comme un navigateur ordinaire.
const NAVIGATEUR = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
export const dossierDonnees = join(dirname(fileURLToPath(import.meta.url)), "donnees");
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function decouper(ligne) {
  const cases = [];
  let cur = "";
  let guillemets = false;
  for (let i = 0; i < ligne.length; i++) {
    const c = ligne[i];
    if (guillemets) {
      if (c === '"' && ligne[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') guillemets = false;
      else cur += c;
    } else if (c === '"') guillemets = true;
    else if (c === ",") { cases.push(cur); cur = ""; }
    else cur += c;
  }
  cases.push(cur);
  return cases;
}

const montantLu = (texte) => (String(texte ?? "").trim() === "" ? NaN : Number(texte));
const centimes = (n) => Math.round(n * 100);

// Les lignes Fab sont refaites à chaque relevé et leur découpage peut changer : on ne se fie
// qu'au total par jour, site et pack. L'identifiant porte ce total (« @centimes#nombre ») et
// seul l'écart avec le dernier total envoyé part. Un total en baisse (remboursement) n'envoie rien.
export function ventesAssets(texte, dejaEnvoyes = []) {
  const groupes = new Map();
  for (const r of lireLignes(texte)) {
    const cle = `asset:${r.date}:${r.site}:${r.pack}`;
    const g = groupes.get(cle) ?? { date: r.date, site: r.site, pack: r.pack, part: 0, prix: 0, nombre: 0 };
    g.part += montantLu(r.part_usd);
    g.prix += montantLu(r.prix_usd);
    g.nombre += 1;
    groupes.set(cle, g);
  }
  const envoye = new Map();
  for (const id of dejaEnvoyes) {
    const m = /^(asset:.+)@(-?\d+)#(\d+)$/.exec(id);
    if (!m) continue;
    const avant = envoye.get(m[1]);
    if (!avant || Number(m[2]) > avant.centimes) envoye.set(m[1], { centimes: Number(m[2]), nombre: Number(m[3]) });
  }
  return [...groupes].flatMap(([cle, g]) => {
    const avant = envoye.get(cle) ?? { centimes: 0, nombre: 0 };
    const total = Number.isFinite(g.part) ? centimes(g.part) : NaN;
    // Hors Fab (lignes refaites à chaque relevé), une vente de plus à 0 $ compte aussi.
    const plusDeVentes = g.site !== "Fab" && g.nombre > avant.nombre;
    if (Number.isFinite(total) && total <= avant.centimes && !plusDeVentes) return [];
    return [{
      id: `${cle}@${total}#${g.nombre}`,
      date: g.date,
      nom: "vente-asset",
      chemin: `/assets/${g.site.toLowerCase().replace(/[^a-z]/g, "")}`,
      montant: Math.max(total - avant.centimes, 0) / 100,
      devise: "USD",
      details: { pack: g.pack, site: g.site, ventes: Math.max(g.nombre - avant.nombre, 0), prix: Math.round(g.prix * 100) / 100 },
    }];
  });
}

const COMPTEURS = ["vues", "telechargements", "paiements", "collections"];
const compteLu = (v) => (/^\d+$/.test(String(v ?? "").trim()) ? Number(v) : null);
const cumulsDe = (ligne) => Object.fromEntries(COMPTEURS.map((m) => [m, compteLu(ligne[m])]));
const plusGrand = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));

function lireLignes(texte) {
  const lignes = texte.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lignes.length < 2) return [];
  const entete = decouper(lignes[0]);
  return lignes.slice(1).map((l) => {
    const cases = decouper(l);
    return Object.fromEntries(entete.map((nom, i) => [nom, cases[i] ?? ""]));
  });
}

// Cumuls déjà envoyés par jour, site et pack : l'identifiant les porte (« @vues/téléch./paiements/collections »).
function cumulsEnvoyes(dejaEnvoyes) {
  const envoyes = new Map();
  for (const id of dejaEnvoyes) {
    const m = /^(assets-jour:.+)@([^@]*)$/.exec(id);
    if (!m) continue;
    const lus = m[2].split("/");
    const avant = envoyes.get(m[1]) ?? {};
    envoyes.set(m[1], Object.fromEntries(COMPTEURS.map((c, i) => [c, plusGrand(avant[c] ?? null, compteLu(lus[i]))])));
  }
  return envoyes;
}

// Compteurs d'assets (compteurs-historique.csv du relevé) : des cumuls depuis la mise en vente.
// Chaque relevé envoie, par site et par pack, ce qui dépasse le plus haut cumul déjà vu ou déjà
// envoyé (plusieurs jours si un relevé a manqué ; un relevé refait le même jour n'envoie que le
// supplément). Un compteur en baisse (ligne Fab absente notée 0, collection retirée) ne fait donc
// rien repartir : seule une hausse au-dessus de ce plus haut compte. Un compteur vide ne part pas,
// le premier relevé sert de départ.
export function compteursAssets(texte, dejaEnvoyes = []) {
  const envoyes = cumulsEnvoyes(dejaEnvoyes);
  const suites = new Map();
  for (const r of lireLignes(texte)) {
    const cle = `${r.site}:${r.pack}`;
    suites.set(cle, [...(suites.get(cle) ?? []), r]);
  }
  return [...suites].flatMap(([cle, suite]) => {
    const triee = [...suite].sort((a, b) => a.releve.localeCompare(b.releve));
    let plusHaut = cumulsDe(triee[0]);
    return triee.slice(1).flatMap((r) => {
      const cleJour = `assets-jour:${r.releve}:${cle}`;
      const actuel = cumulsDe(r);
      const envoye = envoyes.get(cleJour) ?? {};
      // Compteur par compteur : un envoi du matin sans paiements ne masque pas le plus haut d'hier.
      const depart = Object.fromEntries(COMPTEURS.map((m) => [m, plusGrand(plusHaut[m], envoye[m] ?? null)]));
      plusHaut = Object.fromEntries(COMPTEURS.map((m) => [m, plusGrand(depart[m], actuel[m])]));
      const ecarts = Object.fromEntries(
        COMPTEURS.filter((m) => depart[m] !== null && actuel[m] !== null).map((m) => [m, Math.max(actuel[m] - depart[m], 0)]),
      );
      if (!Object.values(ecarts).some((n) => n > 0)) return [];
      return [{
        id: `${cleJour}@${COMPTEURS.map((m) => actuel[m] ?? "").join("/")}`,
        date: r.releve,
        nom: "assets-jour",
        chemin: `/assets/${r.site.toLowerCase().replace(/[^a-z]/g, "")}`,
        montant: null,
        devise: "USD",
        details: { pack: r.pack, site: r.site, ...ecarts },
      }];
    });
  });
}

export function invalide(vente) {
  const lue = DATE.test(vente.date ?? "") ? new Date(`${vente.date}T00:00:00Z`) : null;
  if (!lue || Number.isNaN(lue.getTime()) || lue.toISOString().slice(0, 10) !== vente.date) return `date illisible (${vente.date})`;
  if (vente.montant !== null && !Number.isFinite(vente.montant)) return `montant illisible (${vente.montant})`;
  return null;
}

export function charge(vente, site) {
  const [a, m, j] = vente.date.split("-").map(Number);
  return {
    type: "event",
    payload: {
      website: site,
      hostname: HOTE,
      url: vente.chemin,
      name: vente.nom,
      language: "fr-FR",
      screen: "1920x1080",
      timestamp: Date.UTC(a, m - 1, j, 12) / 1000,
      data: vente.montant === null ? { ...vente.details } : { ...vente.details, revenue: vente.montant, currency: vente.devise },
    },
  };
}

export function lireJournal(chemin) {
  return existsSync(chemin) ? JSON.parse(readFileSync(chemin, "utf8")) : [];
}

function ecrireJournal(chemin, ids) {
  mkdirSync(dirname(chemin), { recursive: true });
  const provisoire = `${chemin}.tmp`;
  writeFileSync(provisoire, JSON.stringify(ids, null, 1));
  renameSync(provisoire, chemin);
}

const VERROU_ABANDONNE_MS = 10 * 60 * 1000;
const ATTENTE_VERROU_MS = 2 * 60 * 1000;
const PAS_ATTENTE_MS = 25;
// Un envoi ne dure jamais plus que la durée au-delà de laquelle un verrou passe pour abandonné.
const DELAI_ENVOI_MS = 30 * 1000;

// Un seul envoi à la fois par journal : deux relevés lancés ensemble (tâche du matin rattrapée,
// relevé à la main) liraient le même journal et posteraient deux fois les mêmes ventes.
async function avecVerrou(journal, action) {
  const verrou = `${journal}.verrou`;
  mkdirSync(dirname(verrou), { recursive: true });
  const limite = Date.now() + ATTENTE_VERROU_MS;
  for (;;) {
    try {
      closeSync(openSync(verrou, "wx"));
      break;
    } catch (e) {
      // EPERM : sous Windows, verrou en cours de suppression par l’autre envoi.
      if (e.code !== "EEXIST" && e.code !== "EPERM") throw e;
      const etat = statSync(verrou, { throwIfNoEntry: false });
      const age = etat ? Date.now() - etat.mtimeMs : 0;
      if (age > VERROU_ABANDONNE_MS) rmSync(verrou, { force: true });
      else if (Date.now() > limite) throw new Error(`Envoi déjà en cours (${verrou}) : réessayer plus tard.`);
      else await new Promise((fin) => setTimeout(fin, PAS_ATTENTE_MS));
    }
  }
  try {
    return await action();
  } finally {
    rmSync(verrou, { force: true });
  }
}

// Une vente illisible n'est ni envoyée ni notée : elle repartira quand le relevé sera corrigé.
export function envoyer(ventes, options) {
  return avecVerrou(options.journal, () => envoyerSansVerrou(ventes, options));
}

async function posterUmami(vente, { site, adresse, fetch }) {
  const rep = await fetch(adresse, {
    method: "POST",
    signal: AbortSignal.timeout(DELAI_ENVOI_MS),
    headers: { "content-type": "application/json", "user-agent": NAVIGATEUR },
    body: JSON.stringify(charge(vente, site)),
  });
  if (!rep.ok) throw new Error(`Umami a refusé ${vente.id} : ${rep.status} ${await rep.text()}`);
  const corps = await rep.json();
  if (corps.beep) throw new Error(`Umami a pris l'envoi de ${vente.id} pour un robot`);
}

async function envoyerSansVerrou(ventes, { journal, site = SITE_VENTES, adresse = ADRESSE, fetch = globalThis.fetch, poster = posterUmami }) {
  const deja = lireJournal(journal);
  ecrireJournal(journal, deja);
  const connus = new Set(deja);
  const nouvelles = ventes.filter((v) => !connus.has(v.id));
  const valides = [];
  let ecartees = 0;
  for (const v of nouvelles) {
    const raison = invalide(v);
    if (raison) { ecartees++; console.error(`Vente écartée ${v.id} : ${raison}`); }
    else valides.push(v);
  }
  for (const v of valides) {
    await poster(v, { site, adresse, fetch });
    connus.add(v.id);
    ecrireJournal(journal, [...connus]);
  }
  return { envoyees: valides.length, deja: ventes.length - nouvelles.length, ecartees };
}

/** Journal PostHog d'une source : à côté de celui d'Umami (envoyes-amazon.json → envoyes-amazon-posthog.json). */
export const journalPosthog = (journalUmami) => journalUmami.replace(/\.json$/, "-posthog.json");

/**
 * Envoie à Umami puis à PostHog, chacun avec son journal : un journal PostHog vide reprend tout l'historique.
 * `fabrique(idsDejaEnvoyes)` donne les ventes à envoyer à une destination (les assets et les jours Amazon dépendent du journal).
 * Un échec d'une destination n'empêche pas l'autre ; il est relancé à la fin pour que la tâche échoue.
 */
export async function envoyerPartout(fabrique, journalUmami, { fetch = globalThis.fetch } = {}) {
  const destinations = [
    ["umami", { journal: journalUmami, fetch }],
    ["posthog", { journal: journalPosthog(journalUmami), fetch, poster: (v, o) => posterPosthog(v, { fetch: o.fetch }) }],
  ];
  const bilan = {};
  const echecs = [];
  for (const [nom, options] of destinations) {
    try {
      // Ventes calculées sous le verrou : un envoi concurrent ne peut pas changer le journal entre-temps.
      bilan[nom] = await avecVerrou(options.journal, () => envoyerSansVerrou(fabrique(lireJournal(options.journal)), options));
    } catch (probleme) {
      bilan[nom] = { echec: probleme.message };
      echecs.push(probleme);
    }
  }
  console.log(JSON.stringify(bilan));
  if (echecs.length) throw echecs[0];
  return bilan;
}

if (lanceDirectement(import.meta.url)) {
  const [mode, fichier] = process.argv.slice(2);
  if (mode !== "assets" || !fichier) {
    console.error("Usage : node ventes/envoi.mjs assets <ventes.csv>");
    process.exit(2);
  }
  const journal = join(dossierDonnees, "envoyes-assets.json");
  const texte = readFileSync(fichier, "utf8");
  // Le relevé écrit l'historique des compteurs à côté de la base des ventes.
  const cheminHistorique = join(dirname(fichier), "compteurs-historique.csv");
  const historique = existsSync(cheminHistorique) ? readFileSync(cheminHistorique, "utf8") : "";
  await envoyerPartout((deja) => [...ventesAssets(texte, deja), ...compteursAssets(historique, deja)], journal);
}
