import { test } from "node:test";
import assert from "node:assert/strict";
import { nombre, lireTableau, ventesAmazon } from "./amazon.mjs";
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

test("n'envoie que les jours d'avant-hier et plus anciens", () => {
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes: [ligne("2026-11-25", "3", "0", "0", "€0,00"), ligne("2026-11-24", "1", "0", "0", "€0,00"), ligne("2026-11-16", "7", "0", "0", "€0,00")] }, codes: {} };
  assert.deepEqual(ventesAmazon(releve).map((v) => v.date), ["2026-11-24", "2026-11-16"]);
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

test("un jour au gain masqué n'est pas envoyé", () => {
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes: [ligne("2026-11-20", "5", "1", "1", "-")] }, codes: {} };
  assert.deepEqual(ventesAmazon(releve), []);
});

test("un code aux gains masqués attend, comme le total du jour", () => {
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes: [] }, codes: { "gtainside01-21": { entete: ENTETE, lignes: [ligne("2026-11-20", "5", "0", "0", "-")] } } };
  assert.deepEqual(ventesAmazon(releve), []);
});

test("un jour sans clic ni commande n'est pas envoyé", () => {
  const releve = { date: "2026-11-26", tout: { entete: ENTETE, lignes: [ligne("2026-11-10", "0", "0", "0", "€0,00")] }, codes: {} };
  assert.deepEqual(ventesAmazon(releve), []);
});
