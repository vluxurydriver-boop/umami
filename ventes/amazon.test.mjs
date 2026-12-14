import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nombre, lireTableau, ventesAmazon, envoyerAmazon } from "./amazon.mjs";
import { charge } from "./envoi.mjs";

const ENTETE = ["Date", "Clics", "Articles commandés", "Taux de conversion des produits", "Montant Total commandé", "Articles expédiés nets", "Articles retournés", "Total des recettes", "Total des revenus", "Bonus"];
const ligne = (date, clics, commandes, expedies, gains) => [date, clics, commandes, "0,00%", "€0,00", expedies, "0", "€0,00", gains, "€0,00"];

test("lit les nombres d'Amazon : euros, estimations et valeurs masquées", () => {
  assert.equal(nombre("€1 234,56"), 1234.56);
  assert.equal(nombre("~3"), 3);
  assert.equal(nombre("-"), null);
  assert.equal(nombre("7"), 7);
});

test("lit le tableau groupé par date", () => {
  const [l] = lireTableau({ entete: ENTETE, lignes: [ligne("2026-11-16", "7", "1", "1", "€0,45")] });
  assert.deepEqual(l, { date: "2026-11-16", clics: 7, commandes: 1, expedies: 1, gains: 0.45 });
});

test("n'envoie que les jours d'avant-hier et plus anciens, au total comme par code", () => {
  const lignes = [ligne("2026-11-25", "3", "0", "0", "€0,00"), ligne("2026-11-24", "1", "0", "0", "€0,00"), ligne("2026-11-16", "7", "0", "0", "€0,00")];
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes }, codes: { "gtainside01-21": { entete: ENTETE, lignes } } };
  assert.deepEqual(ventesAmazon(releve).map((v) => v.id), ["amazon:2026-11-24:tous", "amazon:2026-11-16:tous", "amazon:2026-11-24:gtainside01-21", "amazon:2026-11-16:gtainside01-21"]);
});

test("le total du jour porte les gains en revenu, le détail par code n'en porte pas", () => {
  const releve = {
    date: "2026-11-26",
    tout: { entete: ENTETE, lignes: [ligne("2026-11-20", "5", "1", "1", "€0,45")] },
    codes: { "gtainside01-21": { entete: ENTETE, lignes: [ligne("2026-11-20", "5", "1", "1", "€0,45")] } },
  };
  const [jour, code] = ventesAmazon(releve);
  assert.equal(jour.id, "amazon:2026-11-20:tous");
  assert.equal(jour.nom, "amazon-jour");
  assert.equal(jour.montant, 0.45);
  assert.deepEqual(jour.details, { code: "tous", clics: 5, commandes: 1, expedies: 1 });
  assert.equal(code.id, "amazon:2026-11-20:gtainside01-21");
  assert.equal(code.nom, "amazon-code");
  assert.equal(code.montant, null);
  assert.deepEqual(charge(code, "s").payload.data, { code: "gtainside01-21", clics: 5, commandes: 1, expedies: 1, gains: 0.45 });
});

test("un jour au gain masqué part sans revenu, avec ses autres chiffres", () => {
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes: [ligne("2026-11-20", "5", "1", "-", "-")] }, codes: {} };
  const ventes = ventesAmazon(releve);
  assert.deepEqual(ventes.map((v) => v.id), ["amazon:2026-11-20:tous:partiel@5/1//"]);
  assert.deepEqual(charge(ventes[0], "s").payload.data, { code: "tous", clics: 5, commandes: 1 });
});

test("un retour part tel quel, même un jour sans clic ni commande", () => {
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes: [ligne("2026-11-20", "0", "0", "-1", "-€0,45")] }, codes: {} };
  const [jour] = ventesAmazon(releve);
  assert.equal(jour.id, "amazon:2026-11-20:tous");
  assert.deepEqual(charge(jour, "s").payload.data, { code: "tous", clics: 0, commandes: 0, expedies: -1, revenue: -0.45, currency: "EUR" });
});

// Faux Umami et faux PostHog : gardent ce que chacun reçoit. `etat.panne` fait refuser PostHog.
function fauxEnvois() {
  const journal = join(mkdtempSync(join(tmpdir(), "amazon-")), "envoyes-amazon.json");
  const recus = { umami: [], posthog: [] };
  const etat = { panne: false };
  const fetch = async (adresse, { body }) => {
    const envoi = JSON.parse(body);
    if (!adresse.includes("posthog")) recus.umami.push(envoi.payload.data);
    else if (etat.panne) return { ok: false, status: 503, text: async () => "panne" };
    else recus.posthog.push(envoi.properties);
    return { ok: true, json: async () => ({}) };
  };
  return { journal, recus, etat, fetch };
}
const releveDuJour = (...chiffres) => ({ date: "2026-11-26", tout: { entete: ENTETE, lignes: [ligne("2026-11-20", ...chiffres)] } });

// Relevés successifs d'un même jour (clics, commandes, expédiés, gain), puis la somme attendue de ses envois : ce que la page affiche.
for (const [cas, releves, attendu] of [
  ["gain masqué puis affiché", [["5", "1", "-", "-"], ["5", "1", "1", "€0,45"]], [5, 1, 1, 0.45]],
  ["encore masqué au 2e relevé", [["5", "-", "-", "-"], ["6", "1", "-", "-"], ["6", "1", "1", "€0,45"]], [6, 1, 1, 0.45]],
  ["gain jamais affiché", [["5", "-", "-", "-"], ["6", "1", "-", "-"]], [6, 1, 0, 0]],
  ["gain affiché, expédiés toujours masqués", [["5", "1", "-", "-"], ["5", "1", "-", "€0,45"]], [5, 1, 0, 0.45]],
  ["chiffre remasqué puis réaffiché", [["5", "-", "-", "-"], ["-", "1", "-", "-"], ["5", "1", "1", "€0,45"]], [5, 1, 1, 0.45]],
  ["clics corrigés sans nouveau chiffre (la correction attend)", [["5", "-", "-", "-"], ["6", "-", "-", "-"]], [5, 0, 0, 0]],
  ["commande annulée entre-temps", [["2", "1", "0", "-"], ["2", "0", "0", "€0,00"]], [2, 0, 0, 0]],
  ["tout retombe à zéro", [["0", "1", "0", "-"], ["0", "0", "0", "€0,00"]], [0, 0, 0, 0]],
  ["expédition seule, gain jamais affiché", [["0", "0", "1", "-"]], [0, 0, 1, 0]],
  ["gain affiché avant les commandes", [["5", "-", "-", "€0,30"], ["5", "1", "1", "€0,45"]], [5, 1, 1, 0.45]],
  ["masqué après être parti en entier", [["5", "1", "1", "€0,45"], ["5", "1", "1", "-"]], [5, 1, 1, 0.45]],
]) {
  test(`jour Amazon ${cas} : chaque chiffre compte une seule fois, dans Umami comme dans PostHog`, async () => {
    const { journal, recus, fetch } = fauxEnvois();
    for (const chiffres of releves) {
      await envoyerAmazon(releveDuJour(...chiffres), journal, { fetch });
      await envoyerAmazon(releveDuJour(...chiffres), journal, { fetch });
    }
    // Comme la page de suivi : la somme des envois du jour.
    const total = (envois, nom) => Math.round(envois.reduce((s, e) => s + (e[nom] ?? 0), 0) * 100) / 100;
    for (const envois of Object.values(recus)) {
      assert.deepEqual(["clics", "commandes", "expedies", "revenue"].map((nom) => total(envois, nom)), attendu);
    }
  });
}

test("PostHog en panne au 1er relevé : il reçoit ensuite le jour entier, Umami seulement l'écart", async () => {
  const { journal, recus, etat, fetch } = fauxEnvois();
  const chiffres = (envois) => envois.map((e) => [e.clics, e.commandes, e.expedies, e.revenue]);
  etat.panne = true;
  await assert.rejects(envoyerAmazon(releveDuJour("5", "1", "-", "-"), journal, { fetch }), /PostHog a refusé/);
  etat.panne = false;
  await envoyerAmazon(releveDuJour("5", "1", "1", "€0,45"), journal, { fetch });
  assert.deepEqual(chiffres(recus.umami), [[5, 1, undefined, undefined], [0, 0, 1, 0.45]]);
  assert.deepEqual(chiffres(recus.posthog), [[5, 1, 1, 0.45]]);
});

test("un identifiant incomplet retouché à la main, un champ en moins, ne bloque pas le jour", () => {
  const ventes = ventesAmazon(releveDuJour("5", "1", "1", "-"), ["amazon:2026-11-20:tous:partiel@5/1/"]);
  assert.deepEqual(ventes.map((v) => [v.id, v.montant]), [["amazon:2026-11-20:tous:partiel@5/1/1/", null]]);
});

test("un gain qui monte entre deux envois part au centime près", () => {
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes: [ligne("2026-11-20", "5", "1", "1", "€0,45")] }, codes: {} };
  const [jour] = ventesAmazon(releve, ["amazon:2026-11-20:tous:partiel@5///0.3"]);
  assert.equal(jour.id, "amazon:2026-11-20:tous");
  assert.equal(jour.montant, 0.15);
  assert.deepEqual(jour.details, { code: "tous", clics: 0, commandes: 1, expedies: 1 });
});

test("un code aux gains masqués attend qu'Amazon les affiche", () => {
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes: [] }, codes: { "gtainside01-21": { entete: ENTETE, lignes: [ligne("2026-11-20", "5", "0", "0", "-")] } } };
  assert.deepEqual(ventesAmazon(releve), []);
});

test("un jour tout à zéro n'est pas envoyé", () => {
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes: [ligne("2026-11-10", "0", "0", "0", "€0,00")] }, codes: {} };
  assert.deepEqual(ventesAmazon(releve), []);
});
