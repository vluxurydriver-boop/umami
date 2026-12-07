import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { envoyerPartout, journalPosthog } from "./envoi.mjs";
import { chargePosthog, uuidDe } from "./posthog.mjs";

const vente = (id, montant = 1.5) => ({ id, date: "2026-12-01", nom: "vente-asset", chemin: "/assets/itchio", montant, devise: "USD", details: { pack: "P", ventes: 1 } });
const dossier = () => mkdtempSync(join(tmpdir(), "posthog-"));
const reponseOk = { ok: true, json: async () => ({}) };

test("la charge PostHog porte la vraie date, le revenu et aucune fiche personne", () => {
  const c = chargePosthog(vente("asset:x@150#1"));
  assert.equal(c.event, "vente-asset");
  assert.equal(c.timestamp, "2026-12-01T12:00:00Z");
  assert.equal(c.properties.revenue, 1.5);
  assert.equal(c.properties.currency, "USD");
  assert.equal(c.properties.$process_person_profile, false);
  assert.equal(c.properties.vente_id, "asset:x@150#1");
});

test("une vente sans revenu n'a ni revenue ni currency", () => {
  const c = chargePosthog(vente("amazon:2026-12-01:gtainside01-21", null));
  assert.equal("revenue" in c.properties, false);
  assert.equal("currency" in c.properties, false);
});

test("l'identifiant PostHog est un UUID stable tiré de l'id de la vente", () => {
  assert.equal(uuidDe("a"), uuidDe("a"));
  assert.notEqual(uuidDe("a"), uuidDe("b"));
  assert.match(uuidDe("a"), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("un journal PostHog vide reprend l'historique déjà envoyé à Umami", async () => {
  const d = dossier();
  const journal = join(d, "envoyes-x.json");
  writeFileSync(journal, JSON.stringify(["a"]));
  const adresses = [];
  const fetchFaux = async (url) => { adresses.push(url); return reponseOk; };
  const bilan = await envoyerPartout(() => [vente("a"), vente("b")], journal, { fetch: fetchFaux });
  assert.equal(bilan.umami.envoyees, 1);
  assert.equal(bilan.posthog.envoyees, 2);
  assert.deepEqual(JSON.parse(readFileSync(journalPosthog(journal), "utf8")).sort(), ["a", "b"]);
  assert.equal(adresses.filter((u) => u.includes("posthog")).length, 2);
});

test("PostHog en panne n'empêche pas l'envoi à Umami, mais fait échouer la tâche", async () => {
  const d = dossier();
  const journal = join(d, "envoyes-x.json");
  const fetchFaux = async (url) => (url.includes("posthog") ? { ok: false, status: 503, text: async () => "panne" } : reponseOk);
  await assert.rejects(envoyerPartout(() => [vente("a")], journal, { fetch: fetchFaux }), /PostHog a refusé a : 503/);
  assert.deepEqual(JSON.parse(readFileSync(journal, "utf8")), ["a"]);
  assert.deepEqual(JSON.parse(readFileSync(journalPosthog(journal), "utf8")), []);
});

test("chaque destination calcule ses ventes avec son propre journal", async () => {
  const d = dossier();
  const journal = join(d, "envoyes-x.json");
  writeFileSync(journal, JSON.stringify(["deja-umami"]));
  const vus = [];
  await envoyerPartout((deja) => { vus.push(deja); return []; }, journal, { fetch: async () => reponseOk });
  assert.deepEqual(vus, [["deja-umami"], []]);
});
