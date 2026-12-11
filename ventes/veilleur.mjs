// Veilleur des relevés automatiques (tâche Windows « Veilleur releves », 20 h, après le dernier essai de 18 h 55).
// Vérifie les 3 relevés (Amazon et soluce : du jour ; ventes 3D : de moins de 7 jours), puis prévient Sentry (projet « releves », surveillance « releves-du-jour ») :
// - tout est là : check-in « ok » ;
// - un relevé manque : check-in « error » + une erreur Sentry qui nomme les relevés manquants (e-mail) ;
// - le veilleur ne passe pas (PC éteint, tâche cassée) : Sentry alerte seul, faute de check-in.
// Il envoie aussi à PostHog l'événement « releves-etat » (date du dernier relevé de chaque sorte), lu par la page de suivi.
// Avec --etat (tâche Windows « Etat releves », chaque heure de 7 h 45 à 19 h 45) : l'événement PostHog seul, sans Sentry,
// pour que la page suive les relevés dans la journée ; avant 20 h, un relevé dû aujourd'hui et pas encore fait est « en attente ».
// Son journal (donnees/journal-etat.txt) n'est pas celui du veilleur : deux « >> » sur un même fichier, et le 2e ne démarre pas.
// Adresse d'envoi Sentry (DSN) : ventes/donnees/sentry-dsn.txt, hors git (dépôt public).
// Usage : node ventes/veilleur.mjs [--etat] [--essai]   (--essai : affiche le bilan sans rien envoyer)
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { heureParis, jourParis, joursEntre } from "./depart.mjs";
import { lanceDirectement } from "./lance_directement.mjs";
import { chargeEvenement, posterChargePosthog } from "./posthog.mjs";

const ICI = dirname(fileURLToPath(import.meta.url));
const RELEVE_AMAZON = join(ICI, "donnees", "releve-amazon.json");
const RELEVE_VENTES = "D:/Projets/150_nouveaux_modeles_3D_V1/_travail/ventes/releve.json";
const DEPOT_SOLUCE = "D:/Projets/gta-inside-site";
const MARQUE_SOLUCE = "soluce du jour (automatique)";
const FICHIER_DSN = join(ICI, "donnees", "sentry-dsn.txt");
// Date du dernier relevé réussi de chaque sorte, gardée d'un passage à l'autre (hors git, comme tout donnees/).
const MEMOIRE = join(ICI, "donnees", "derniers-releves.json");
const SURVEILLANCE = "releves-du-jour";
// Ventes 3D relevées une fois par semaine : même valeur que « --tous-les » dans lancer_releve.cmd (dépôt des packs 3D).
export const VENTES_TOUS_LES = 7;
// Même horaire que la tâche Windows ; 60 min de marge avant que Sentry crie « manqué ».
const REGLAGE_SURVEILLANCE = {
  schedule: { type: "crontab", value: "0 20 * * *" },
  timezone: "Europe/Paris",
  checkin_margin: 60,
  max_runtime: 10,
  failure_issue_threshold: 1,
  recovery_threshold: 1,
};

/** Liste les relevés qui manquent (Amazon et soluce : du jour ; ventes 3D : de la semaine). `commitsSoluce` : [{ date: ISO, sujet }]. */
export function relevesManquants({ maintenant, dateAmazon, dateVentes, commitsSoluce }) {
  const jour = jourParis(maintenant);
  const manquants = [];
  if (dateAmazon !== jour) manquants.push("Amazon Partenaires");
  const ageVentes = joursEntre(dateVentes, jour);
  if (!(ageVentes >= 0 && ageVentes < VENTES_TOUS_LES)) manquants.push("ventes Asset Company");
  const soluce = commitsSoluce.some(
    ({ date, sujet }) => sujet.includes(MARQUE_SOLUCE) && jourParis(new Date(date)) === jour,
  );
  if (!soluce) manquants.push("soluce GTA du jour");
  return manquants;
}

// Heure du veilleur : avant, les essais horaires du jour ne sont pas finis (derniers : Amazon 18 h 55, ventes 18 h 37).
export const HEURE_VEILLEUR = 20;
const SORTES = { "Amazon Partenaires": "amazon", "soluce GTA du jour": "soluce", "ventes Asset Company": "ventes" };

/**
 * Passage « --etat » : avant 20 h à Paris, un relevé dû aujourd'hui est « en attente » (fait hier pour Amazon et la soluce,
 * il y a 7 jours pile pour les ventes). Un relevé déjà en retard reste manquant ; à partir de 20 h, tout ce qui manque manque.
 */
export function repartir(manquants, maintenant, derniers) {
  if (heureParis(maintenant) >= HEURE_VEILLEUR) return { manquants, enAttente: [] };
  const jour = jourParis(maintenant);
  const duAujourdhui = (nom) => {
    const sorte = SORTES[nom];
    return joursEntre(derniers?.[sorte], jour) === (sorte === "ventes" ? VENTES_TOUS_LES : 1);
  };
  return { manquants: manquants.filter((nom) => !duAujourdhui(nom)), enAttente: manquants.filter(duAujourdhui) };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateOuRien = (texte) => (typeof texte === "string" && DATE.test(texte) ? texte : null);

/** Jour du dernier relevé réussi de chaque sorte (soluce : jour à Paris de son dernier commit), `null` si introuvable. */
export function derniersReleves({ dateAmazon, dateVentes, commitsSoluce }) {
  const joursSoluce = commitsSoluce
    .filter(({ sujet }) => sujet.includes(MARQUE_SOLUCE))
    .map(({ date }) => new Date(date))
    .filter((date) => !Number.isNaN(date.getTime()))
    .map(jourParis)
    .sort();
  return { amazon: dateOuRien(dateAmazon), soluce: joursSoluce.at(-1) ?? null, ventes: dateOuRien(dateVentes) };
}

/**
 * Garde, sorte par sorte, la plus récente des dates lue et notée au passage précédent : le lanceur efface
 * le relevé avant chaque essai, un essai raté ne doit pas faire oublier le dernier réussi.
 * Une date postérieure à `jour` est écartée (elle resterait collée pour toujours).
 */
export function fusionnerDerniers(notes, lus, jour) {
  const valide = (date) => {
    const lue = dateOuRien(date);
    return lue !== null && lue <= jour ? lue : null;
  };
  return Object.fromEntries(
    Object.entries(lus).map(([sorte, date]) => {
      const [lue, notee] = [valide(date), valide(notes?.[sorte])];
      return [sorte, lue === null || (notee !== null && notee > lue) ? notee : lue];
    }),
  );
}

/** Événement PostHog « releves-etat » : ce que le tableau « Suivi VLLV » affiche dans son bloc État. */
export function chargeEtat({ maintenant, derniers, manquants, enAttente = [] }) {
  return chargeEvenement({
    nom: "releves-etat",
    emetteur: "veilleur-releves",
    horodatage: maintenant.toISOString(),
    proprietes: {
      ...derniers,
      a_l_heure: Object.keys(derniers).length - manquants.length - enAttente.length,
      manquants: manquants.join(", ") || "aucun",
      en_attente: enAttente.join(", ") || "aucun",
    },
  });
}

/** « https://CLE@HOTE/PROJET » → morceaux utiles ; refuse toute autre forme. */
export function lireDsn(texte) {
  const correspondance = /^https:\/\/([0-9a-f]+)@([a-z0-9.-]+)\/(\d+)$/.exec(texte.trim());
  if (!correspondance) throw new Error("DSN Sentry illisible (attendu : https://CLE@HOTE/PROJET)");
  const [, cle, hote, projet] = correspondance;
  return { cle, hote, projet, texte: texte.trim() };
}

/** Un fichier absent ou abîmé compte comme un relevé manquant, jamais comme une panne du veilleur. */
function dateDuReleve(chemin) {
  try {
    return JSON.parse(readFileSync(chemin, "utf8")).date ?? null;
  } catch {
    return null;
  }
}

/** Sortie de `git log --format=%aI%x09%s` → [{ date, sujet }] ; un sujet peut contenir une tabulation. */
export function lireCommits(sortie) {
  return sortie
    .split(/\r?\n/)
    .filter(Boolean)
    .map((ligne) => {
      const [date, ...reste] = ligne.split("\t");
      return { date, sujet: reste.join("\t") };
    });
}

// Seulement les commits de soluce : les autres commits du site ne repoussent pas la dernière soluce hors de la lecture.
// Depuis le 08/12, la soluce se fait dans GitHub Actions : ses commits n'arrivent pas seuls dans la copie du PC.
// `fetch` met à jour origin/main sans toucher aux fichiers ni à la branche locale ; hors ligne, la dernière copie connue sert.
function commitsSoluce() {
  try {
    // Jamais de fenêtre de connexion GitHub à 20 h : un accès expiré échoue tout de suite.
    // --no-write-fetch-head : un `git pull` lancé au même moment par une autre session ne relit pas notre fetch.
    execFileSync("git", ["-C", DEPOT_SOLUCE, "fetch", "-q", "--no-write-fetch-head", "origin", "main"], {
      stdio: ["ignore", "ignore", "pipe"],
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
    });
  } catch (probleme) {
    // Réseau, accès ou dépôt occupé : on lit ce qui est déjà là, et le journal le dit.
    const raison = probleme.stderr?.trim().split("\n")[0] || probleme.code || probleme.message;
    console.error(`dépôt GTA : mise à jour depuis GitHub ratée (${raison}), copie locale lue`);
  }
  const lire = (branches) =>
    execFileSync(
      "git",
      ["-C", DEPOT_SOLUCE, "log", ...branches, "-n", "5", "--fixed-strings", `--grep=${MARQUE_SOLUCE}`, "--format=%aI%x09%s"],
      { encoding: "utf8" },
    );
  for (const branches of [["HEAD", "origin/main"], ["HEAD"]]) {
    try {
      return lireCommits(lire(branches));
    } catch {
      // origin/main absent : on retente avec la branche locale seule.
    }
  }
  return [];
}

function lireMemoire() {
  try {
    return JSON.parse(readFileSync(MEMOIRE, "utf8"));
  } catch {
    return {};
  }
}

async function envoyer(url, options) {
  const reponse = await fetch(url, { ...options, signal: AbortSignal.timeout(15_000) });
  if (!reponse.ok) throw new Error(`Sentry a répondu ${reponse.status} : ${(await reponse.text()).slice(0, 200)}`);
}

function checkIn(dsn, statut) {
  return envoyer(`https://${dsn.hote}/api/${dsn.projet}/cron/${SURVEILLANCE}/${dsn.cle}/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: statut, monitor_config: REGLAGE_SURVEILLANCE }),
  });
}

function erreur(dsn, manquants, jour) {
  const evenement = {
    event_id: randomUUID().replaceAll("-", ""),
    timestamp: Date.now() / 1000,
    platform: "node",
    level: "error",
    logger: "veilleur",
    message: { formatted: `Relevés manquants le ${jour} : ${manquants.join(", ")}` },
    // Un seul problème Sentry pour toutes les journées ratées : il revient au lieu de s'empiler.
    fingerprint: ["releves-manquants"],
    tags: Object.fromEntries(manquants.map((nom) => [`manque.${nom.split(" ")[0].toLowerCase()}`, "oui"])),
  };
  const corps = [
    JSON.stringify({ event_id: evenement.event_id, dsn: dsn.texte }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(evenement),
  ].join("\n");
  return envoyer(`https://${dsn.hote}/api/${dsn.projet}/envelope/?sentry_key=${dsn.cle}&sentry_version=7`, {
    method: "POST",
    headers: { "Content-Type": "application/x-sentry-envelope" },
    body: corps,
  });
}

export async function principal(argumentsLigne, maintenant = new Date()) {
  const jour = jourParis(maintenant);
  const lus = { dateAmazon: dateDuReleve(RELEVE_AMAZON), dateVentes: dateDuReleve(RELEVE_VENTES), commitsSoluce: commitsSoluce() };
  const etatSeul = argumentsLigne.includes("--etat");
  const tous = relevesManquants({ maintenant, ...lus });
  const derniers = fusionnerDerniers(lireMemoire(), derniersReleves(lus), jour);
  const { manquants, enAttente } = etatSeul ? repartir(tous, maintenant, derniers) : { manquants: tous, enAttente: [] };
  const etat = chargeEtat({ maintenant, derniers, manquants, enAttente });
  const bilan =
    tous.length === 0 ? "les 3 relevés sont faits" : enAttente.length > 0 ? `en attente : ${enAttente.join(", ")}` : `manquent : ${manquants.join(", ")}`;
  console.log(`${maintenant.toISOString()} veilleur${etatSeul ? " (état)" : ""} ${jour} : ${bilan}`);
  if (argumentsLigne.includes("--essai")) {
    console.log(`PostHog recevrait : ${JSON.stringify(etat.properties)}`);
    return manquants.length === 0 ? 0 : 3;
  }
  if (etatSeul) {
    // Affichage seul : ni check-in ni erreur Sentry (l'alerte reste au passage de 20 h). Chaque échec est nommé au journal.
    const rates = [];
    try {
      await posterChargePosthog(etat, "l'état des relevés");
    } catch ({ message, cause }) {
      rates.push(`PostHog : ${message}${cause?.code ? ` (${cause.code})` : ""}`);
    }
    try {
      writeFileSync(MEMOIRE, JSON.stringify(derniers, null, 1));
    } catch (probleme) {
      rates.push(`mémoire des relevés : ${probleme.message}`);
    }
    if (rates.length > 0) throw new Error(rates.join(" ; "));
    return 0;
  }
  const dsn = lireDsn(readFileSync(FICHIER_DSN, "utf8"));
  // Le check-in part même si l'erreur détaillée ou PostHog échoue : c'est lui qui déclenche l'alerte.
  // PostHog raté : le veilleur finit en échec (journal) et le tableau garde l'état précédent, daté.
  const envois = [
    ["erreur Sentry", manquants.length > 0 ? erreur(dsn, manquants, jour) : Promise.resolve()],
    ["check-in Sentry", checkIn(dsn, manquants.length === 0 ? "ok" : "error")],
    ["PostHog", posterChargePosthog(etat, "l'état des relevés")],
  ];
  const resultats = await Promise.allSettled(envois.map(([, envoi]) => envoi));
  const rates = resultats.flatMap((resultat, i) => {
    if (resultat.status !== "rejected") return [];
    const { message, cause } = resultat.reason;
    return [`${envois[i][0]} : ${message}${cause?.code ? ` (${cause.code})` : ""}`];
  });
  // La mémoire ne sert qu'à l'affichage : écrite après les envois, son échec ne bloque jamais l'alerte.
  try {
    writeFileSync(MEMOIRE, JSON.stringify(derniers, null, 1));
  } catch (probleme) {
    rates.push(`mémoire des relevés : ${probleme.message}`);
  }
  if (rates.length > 0) throw new Error(rates.join(" ; "));
  return manquants.length === 0 ? 0 : 3;
}

if (lanceDirectement(import.meta.url)) {
  principal(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((probleme) => {
      // Chaque envoi refusé est nommé. Panne avant les envois ou check-in raté : Sentry alertera seul à 21 h. PostHog raté : le tableau garde l'état précédent.
      const qui = process.argv.includes("--etat") ? "État des relevés (affichage seul, sans alerte)" : "Veilleur";
      console.error(`${qui} en échec : ${probleme.message}`);
      process.exitCode = 1;
    });
}
