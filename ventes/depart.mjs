// Décide si un relevé (Amazon par script, assets par Claude) peut partir. Les tâches partent plusieurs fois par jour
// (horaires, ouverture de session, déverrouillage du PC) : ce contrôle évite de consommer du quota ou de solliciter Amazon pour rien.
// Usage : node ventes/depart.mjs <releve.json> <essais.json> [--tous-les <jours>]
// Les ventes 3D partent une fois par semaine (--tous-les 7, choix de Valentin du 08/12) : VENTES_TOUS_LES du veilleur doit suivre.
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

export function heureParis(date) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(date));
}

/** Jours écoulés de `debut` à `fin` (dates « AAAA-MM-JJ ») ; NaN si une date est illisible. */
export function joursEntre(debut, fin) {
  return Math.round((Date.parse(`${fin}T00:00:00Z`) - Date.parse(`${debut}T00:00:00Z`)) / 86_400_000);
}

/**
 * `dateReleve` : date écrite dans le dernier relevé réussi (le lanceur l'efface avant chaque nouvel essai).
 * `tousLes` : un relevé fait il y a moins de `tousLes` jours suffit (1 = un par jour ; 7 = un par semaine).
 */
export function decider({ maintenant, dateReleve, essais, tousLes = 1 }) {
  const jour = jourParis(maintenant);
  const refus = { partir: false, essais };
  const ecart = joursEntre(dateReleve, jour);
  if (ecart >= 0 && ecart < tousLes) return refus;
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

export function principal([cheminReleve, cheminEssais, ...options], maintenant = new Date()) {
  if (!cheminReleve || !cheminEssais) throw new Error("usage : node depart.mjs <releve.json> <essais.json> [--tous-les <jours>]");
  // Une option mal tapée ferait repartir les ventes 3D chaque jour, sans rien dire : on la refuse.
  const inconnues = options.filter((option, i) => option !== "--tous-les" && options[i - 1] !== "--tous-les");
  if (inconnues.length > 0) throw new Error(`option inconnue : ${inconnues.join(" ")}`);
  const position = options.indexOf("--tous-les");
  const tousLes = position === -1 ? 1 : Number(options[position + 1]);
  if (!Number.isInteger(tousLes) || tousLes < 1) throw new Error("--tous-les attend un nombre entier de jours (1 ou plus)");
  const anciens = lireJson(cheminEssais);
  const { partir, essais } = decider({
    maintenant,
    dateReleve: lireJson(cheminReleve)?.date ?? null,
    essais: Array.isArray(anciens) ? anciens : [],
    tousLes,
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
