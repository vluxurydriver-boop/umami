// Décide si un relevé (Amazon par script, assets par Claude) peut partir. Les tâches partent plusieurs fois par jour
// (horaires, ouverture de session, déverrouillage du PC) : ce contrôle évite de consommer du quota ou de solliciter Amazon pour rien.
// Usage : node ventes/depart.mjs <releve.json> <essais.json>
// Codes lus par les lanceurs .cmd : 0 = le relevé peut partir, 2 = rien à faire (silencieux), 1 = erreur.
import { readFileSync, writeFileSync } from "node:fs";
import { lanceDirectement } from "./lance_directement.mjs";

const ESSAIS_MAX_PAR_JOUR = 3;
// Un essai reste pour l'après-midi : le Chrome utile peut être fermé toute la matinée.
const ESSAIS_MAX_AVANT_MIDI = 2;
// Loin de minuit : un relevé commencé la veille et fini le lendemain déclencherait une fausse alerte.
const HEURE_DEBUT = 6;
const HEURE_FIN = 23;
const ECART_MINIMUM_MS = 60 * 60_000;

export function jourParis(date) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(date);
}

function heureParis(date) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(date));
}

/** `dateReleve` : date écrite dans le dernier relevé réussi (le lanceur l'efface avant chaque nouvel essai). */
export function decider({ maintenant, dateReleve, essais }) {
  const jour = jourParis(maintenant);
  const refus = { partir: false, essais };
  if (dateReleve === jour) return refus;
  const heure = heureParis(maintenant);
  if (heure < HEURE_DEBUT || heure >= HEURE_FIN) return refus;
  const duJour = essais.filter((essai) => {
    const date = new Date(typeof essai === "string" ? essai : Number.NaN);
    return !Number.isNaN(date.getTime()) && date <= maintenant && jourParis(date) === jour;
  });
  if (duJour.length >= (heure < 12 ? ESSAIS_MAX_AVANT_MIDI : ESSAIS_MAX_PAR_JOUR)) return refus;
  if (duJour.some((essai) => maintenant - new Date(essai) < ECART_MINIMUM_MS)) return refus;
  return { partir: true, essais: [...duJour, maintenant.toISOString()] };
}

/** Un fichier absent ou abîmé ne doit pas bloquer les relevés pour toujours : on repart de zéro. */
function lireJson(chemin) {
  try {
    return JSON.parse(readFileSync(chemin, "utf8"));
  } catch {
    return null;
  }
}

export function principal([cheminReleve, cheminEssais], maintenant = new Date()) {
  if (!cheminReleve || !cheminEssais) throw new Error("usage : node depart.mjs <releve.json> <essais.json>");
  const anciens = lireJson(cheminEssais);
  const { partir, essais } = decider({
    maintenant,
    dateReleve: lireJson(cheminReleve)?.date ?? null,
    essais: Array.isArray(anciens) ? anciens : [],
  });
  if (!partir) return 2;
  // Écrit AVANT de lancer le relevé : un essai qui plante compte aussi.
  writeFileSync(cheminEssais, `${JSON.stringify(essais)}\n`);
  return 0;
}

if (lanceDirectement(import.meta.url)) {
  try {
    process.exitCode = principal(process.argv.slice(2));
  } catch (erreur) {
    console.error(`Départ refusé : ${erreur.message}`);
    process.exitCode = 1;
  }
}
