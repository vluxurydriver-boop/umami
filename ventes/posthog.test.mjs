import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { envoyerNouveautes } from "./envoi.mjs";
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

test("seules les ventes absentes du journal partent, et y entrent", async () => {
  const journal = join(dossier(), "envoyes-x.json");
  writeFileSync(journal, JSON.stringify(["a"]));
  const adresses = [];
  const vus = [];
  const fetchFaux = async (url) => { adresses.push(url); return reponseOk; };
  const bilan = await envoyerNouveautes((deja) => { vus.push(deja); return [vente("a"), vente("b")]; }, journal, { fetch: fetchFaux });
  assert.equal(bilan.envoyees, 1);
  assert.deepEqual(vus, [["a"]]);
  assert.deepEqual(adresses, ["https://eu.i.posthog.com/i/v0/e/"]);
  assert.deepEqual(JSON.parse(readFileSync(journal, "utf8")), ["a", "b"]);
});

test("PostHog en panne fait échouer la tâche, sans noter la vente", async () => {
  const journal = join(dossier(), "envoyes-x.json");
  const fetchFaux = async () => ({ ok: false, status: 503, text: async () => "panne" });
  await assert.rejects(envoyerNouveautes(() => [vente("a")], journal, { fetch: fetchFaux }), /PostHog a refusé a : 503/);
  assert.deepEqual(JSON.parse(readFileSync(journal, "utf8")), []);
});
