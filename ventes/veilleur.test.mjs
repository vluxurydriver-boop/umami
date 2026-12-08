import { test } from "node:test";
import assert from "node:assert/strict";
import { lireCommits, lireDsn, relevesManquants } from "./veilleur.mjs";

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
