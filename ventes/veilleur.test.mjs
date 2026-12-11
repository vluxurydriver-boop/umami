import { test } from "node:test";
import assert from "node:assert/strict";
import { chargeEtat, derniersReleves, fusionnerDerniers, lireCommits, lireDsn, relevesManquants, repartir } from "./veilleur.mjs";

test("la sortie de git log se lit ligne à ligne, tabulation du sujet comprise", () => {
  const sortie = "2026-12-06T11:28:23+01:00\tfeat: soluce du jour (automatique) : a\tb\r\n2026-12-05T12:36:27+01:00\tfix: x\n";
  assert.deepEqual(lireCommits(sortie), [
    { date: "2026-12-06T11:28:23+01:00", sujet: "feat: soluce du jour (automatique) : a\tb" },
    { date: "2026-12-05T12:36:27+01:00", sujet: "fix: x" },
  ]);
  assert.deepEqual(lireCommits(""), []);
});

// 20 h à Paris.
const MAINTENANT = new Date("2026-12-06T19:00:00Z");
const JOUR = "2026-12-06";
const SOLUCE_DU_JOUR = { date: "2026-12-06T11:28:23+01:00", sujet: "feat: soluce du jour (automatique) : sauvegarde" };

test("rien ne manque quand les 3 relevés datent du jour", () => {
  const manquants = relevesManquants({ maintenant: MAINTENANT, dateAmazon: JOUR, dateVentes: JOUR, commitsSoluce: [SOLUCE_DU_JOUR] });
  assert.deepEqual(manquants, []);
});

test("un relevé d'hier ou absent compte comme manquant", () => {
  const manquants = relevesManquants({ maintenant: MAINTENANT, dateAmazon: "2026-12-05", dateVentes: null, commitsSoluce: [SOLUCE_DU_JOUR] });
  assert.deepEqual(manquants, ["Amazon Partenaires", "ventes Asset Company"]);
});

test("ventes 3D relevées chaque semaine : 6 jours suffisent, 7 jours ou une date future manquent", () => {
  const ventes = (dateVentes) =>
    relevesManquants({ maintenant: MAINTENANT, dateAmazon: JOUR, dateVentes, commitsSoluce: [SOLUCE_DU_JOUR] });
  assert.deepEqual(ventes("2026-11-30"), []);
  assert.deepEqual(ventes("2026-11-29"), ["ventes Asset Company"]);
  assert.deepEqual(ventes("2026-12-07"), ["ventes Asset Company"]);
});

test("la soluce d'hier ou un autre commit du jour ne suffit pas", () => {
  const commits = [
    { date: "2026-12-05T12:36:27+01:00", sujet: "feat: soluce du jour (automatique) : chapitre-1" },
    { date: "2026-12-06T12:00:00+01:00", sujet: "feat: mesure des visites PostHog" },
  ];
  const manquants = relevesManquants({ maintenant: MAINTENANT, dateAmazon: JOUR, dateVentes: JOUR, commitsSoluce: commits });
  assert.deepEqual(manquants, ["soluce GTA du jour"]);
});

test("le jour suit l'heure de Paris, pas UTC", () => {
  // 00 h 30 à Paris le 07/12 = 23 h 30 UTC le 06/12 : la soluce du 06 n'est plus celle du jour.
  const manquants = relevesManquants({
    maintenant: new Date("2026-12-06T23:30:00Z"),
    dateAmazon: "2026-12-07",
    dateVentes: "2026-12-07",
    commitsSoluce: [SOLUCE_DU_JOUR],
  });
  assert.deepEqual(manquants, ["soluce GTA du jour"]);
});

test("le DSN se découpe en clé, hôte et projet, et refuse le reste", () => {
  assert.deepEqual(lireDsn("https://abc123@o1.ingest.de.sentry.io/42\n"), {
    cle: "abc123",
    hote: "o1.ingest.de.sentry.io",
    projet: "42",
    texte: "https://abc123@o1.ingest.de.sentry.io/42",
  });
  assert.throws(() => lireDsn("http://abc@evil.example/1"), /illisible/);
  assert.throws(() => lireDsn(""), /illisible/);
});

test("le dernier relevé de chaque sorte : date du fichier, dernier commit de soluce au jour de Paris", () => {
  const commits = [
    { date: "2026-12-04T10:00:00+01:00", sujet: "feat: soluce du jour (automatique) : a" },
    // 00 h 30 à Paris le 06/12 = 23 h 30 UTC le 05/12.
    { date: "2026-12-05T23:30:00Z", sujet: "feat: soluce du jour (automatique) : b" },
    { date: "2026-12-07T09:00:00+01:00", sujet: "fix: autre chose" },
    { date: "pas une date", sujet: "feat: soluce du jour (automatique) : c" },
  ];
  assert.deepEqual(derniersReleves({ dateAmazon: "2026-12-06", dateVentes: null, commitsSoluce: commits }), {
    amazon: "2026-12-06",
    soluce: "2026-12-06",
    ventes: null,
  });
  assert.deepEqual(derniersReleves({ dateAmazon: 20261206, dateVentes: "06/12/2026", commitsSoluce: [] }), {
    amazon: null,
    soluce: null,
    ventes: null,
  });
});

test("l'état envoyé à PostHog compte les relevés à l'heure, sans fiche personne", () => {
  const derniers = { amazon: JOUR, soluce: "2026-12-05", ventes: JOUR };
  const c = chargeEtat({ maintenant: MAINTENANT, derniers, manquants: ["soluce GTA du jour"] });
  assert.equal(c.event, "releves-etat");
  assert.equal(c.timestamp, MAINTENANT.toISOString());
  assert.deepEqual(c.properties, { ...derniers, a_l_heure: 2, manquants: "soluce GTA du jour", en_attente: "aucun", $process_person_profile: false });
  assert.equal(chargeEtat({ maintenant: MAINTENANT, derniers, manquants: [] }).properties.manquants, "aucun");
});

test("un relevé raté (fichier effacé par son lanceur) garde la date du dernier relevé réussi", () => {
  const notes = { amazon: "2026-12-05", soluce: "2026-12-06", ventes: "2026-12-01" };
  const lus = { amazon: null, soluce: "2026-12-04", ventes: "2026-12-06" };
  assert.deepEqual(fusionnerDerniers(notes, lus, JOUR), { amazon: "2026-12-05", soluce: "2026-12-06", ventes: "2026-12-06" });
  // Première fois (mémoire absente ou abîmée) : les dates lues seules.
  assert.deepEqual(fusionnerDerniers({}, lus, JOUR), lus);
  assert.deepEqual(fusionnerDerniers(null, lus, JOUR), lus);
});

test("une date future ou illisible n'entre pas dans la mémoire", () => {
  const notes = { amazon: "2026-12-31", soluce: "hier", ventes: null };
  const lus = { amazon: "2026-12-04", soluce: "2026-12-07", ventes: "2026-12-05" };
  assert.deepEqual(fusionnerDerniers(notes, lus, JOUR), { amazon: "2026-12-04", soluce: null, ventes: "2026-12-05" });
});

test("passage --etat : avant 20 h, un relevé dû aujourd'hui est en attente ; en retard ou après 20 h, il manque", () => {
  const liste = ["Amazon Partenaires", "soluce GTA du jour"];
  const hier = { amazon: "2026-12-05", soluce: "2026-12-05", ventes: "2026-12-01" };
  // 19 h 45 à Paris en hiver = 18 h 45 UTC ; en été, 20 h 10 à Paris = 18 h 10 UTC.
  assert.deepEqual(repartir(liste, new Date("2026-12-06T18:45:00Z"), hier), { manquants: [], enAttente: liste });
  assert.deepEqual(repartir(liste, new Date("2026-12-06T19:00:00Z"), hier), { manquants: liste, enAttente: [] });
  assert.deepEqual(repartir(liste, new Date("2026-07-06T18:10:00Z"), { amazon: "2026-07-05", soluce: "2026-07-05" }), { manquants: liste, enAttente: [] });
  assert.deepEqual(repartir([], new Date("2026-12-06T08:45:00Z"), hier), { manquants: [], enAttente: [] });
  // Raté hier (dernier succès avant-hier) ou jamais fait : rouge dès le matin, pas « en attente ».
  const rate = { amazon: "2026-12-04", soluce: null, ventes: "2026-12-01" };
  assert.deepEqual(repartir(liste, new Date("2026-12-06T08:45:00Z"), rate), { manquants: liste, enAttente: [] });
  // Ventes chaque semaine : 7 jours pile, dues aujourd'hui ; 8 jours, en retard.
  assert.deepEqual(repartir(["ventes Asset Company"], new Date("2026-12-06T08:45:00Z"), { ventes: "2026-11-29" }).enAttente, ["ventes Asset Company"]);
  assert.deepEqual(repartir(["ventes Asset Company"], new Date("2026-12-06T08:45:00Z"), { ventes: "2026-11-28" }).manquants, ["ventes Asset Company"]);

  const derniers = { amazon: "2026-12-05", soluce: JOUR, ventes: JOUR };
  const c = chargeEtat({ maintenant: MAINTENANT, derniers, manquants: [], enAttente: ["Amazon Partenaires"] });
  assert.equal(c.properties.a_l_heure, 2);
  assert.equal(c.properties.manquants, "aucun");
  assert.equal(c.properties.en_attente, "Amazon Partenaires");
});
