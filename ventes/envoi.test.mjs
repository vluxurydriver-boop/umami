import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ventesAssets, charge, envoyer, invalide } from "./envoi.mjs";

const SITE = "4c4e48f6-28a1-4065-93d1-226302899766";
const ENTETE_CSV = "date,pack,site,prix_usd,part_usd,detail\n";

test("une vente d'asset devient un événement avec la part nette en revenu", () => {
  const [vente] = ventesAssets(ENTETE_CSV + "2026-11-20,Fantasy,Fab,19.99,17.59,\"a, b\"\n");
  assert.equal(vente.id, "asset:2026-11-20:Fab:Fantasy@1759#1");
  assert.equal(vente.nom, "vente-asset");
  assert.equal(vente.chemin, "/assets/fab");
  assert.equal(vente.montant, 17.59);
  assert.equal(vente.devise, "USD");
  assert.deepEqual(vente.details, { pack: "Fantasy", site: "Fab", ventes: 1, prix: 19.99 });
});

test("un rapport Fab redécoupé au même total ne renvoie rien", () => {
  const deja = ["asset:2026-11-20:Fab:Fantasy@3518#1"];
  const deux = ENTETE_CSV + "2026-11-20,Fantasy,Fab,19.99,17.59,\n2026-11-20,Fantasy,Fab,19.99,17.59,\n";
  assert.deepEqual(ventesAssets(deux, deja), []);
});

test("une vente de plus le même jour n'envoie que l'écart", () => {
  const deja = ["asset:2026-11-20:itch.io:Urbain@899#1"];
  const deux = ENTETE_CSV + "2026-11-20,Urbain,itch.io,9.99,8.99,\n2026-11-20,Urbain,itch.io,9.99,8.99,\n";
  const [v] = ventesAssets(deux, deja);
  assert.equal(v.id, "asset:2026-11-20:itch.io:Urbain@1798#2");
  assert.equal(v.montant, 8.99);
  assert.equal(v.details.ventes, 1);
});

test("une vente à 0 $ part quand le nombre de ventes monte", () => {
  const deja = ["asset:2026-11-20:itch.io:Urbain@899#1"];
  const deux = ENTETE_CSV + "2026-11-20,Urbain,itch.io,9.99,8.99,\n2026-11-20,Urbain,itch.io,0,0,\n";
  const [v] = ventesAssets(deux, deja);
  assert.equal(v.id, "asset:2026-11-20:itch.io:Urbain@899#2");
  assert.equal(v.montant, 0);
  assert.equal(v.details.ventes, 1);
});

test("une date impossible est refusée", () => {
  assert.match(invalide({ date: "2026-02-31", montant: 1 }), /date/);
  assert.equal(invalide({ date: "2026-02-28", montant: null }), null);
});

test("une part vide ou une date illisible n'est ni envoyée ni notée", async () => {
  const journal = join(dossier(), "envoyes.json");
  const ventes = ventesAssets(ENTETE_CSV + "2026-11-20,Fantasy,Fab,19.99,,\n18/11/2026,Urbain,Fab,9.99,8.79,\n");
  let appels = 0;
  const fetchFaux = async () => { appels++; return { ok: true, json: async () => ({}) }; };
  const bilan = await envoyer(ventes, { journal, site: SITE, adresse: "https://s/api/send", fetch: fetchFaux });
  assert.equal(appels, 0);
  assert.equal(bilan.ecartees, 2);
  assert.deepEqual(JSON.parse(readFileSync(journal, "utf8")), []);
});

test("la charge porte la vraie date (midi UTC) et le revenu", () => {
  const p = charge({ id: "x", date: "2026-11-20", nom: "vente-asset", chemin: "/assets/fab", montant: 17.59, devise: "USD", details: { pack: "Fantasy" } }, SITE);
  assert.equal(p.type, "event");
  assert.equal(p.payload.website, SITE);
  assert.equal(p.payload.timestamp, Date.UTC(2026, 10, 20, 12) / 1000);
  assert.deepEqual(p.payload.data, { pack: "Fantasy", revenue: 17.59, currency: "USD" });
});

function dossier() {
  return mkdtempSync(join(tmpdir(), "ventes-"));
}

const vente = (id) => ({ id, date: "2026-11-20", nom: "vente-asset", chemin: "/assets/fab", montant: 1, devise: "USD", details: {} });

test("n'envoie que les ventes absentes du journal, et les y ajoute", async () => {
  const journal = join(dossier(), "envoyes.json");
  writeFileSync(journal, JSON.stringify(["a"]));
  const appels = [];
  const fetchFaux = async (url, init) => {
    appels.push(JSON.parse(init.body).payload.data);
    return { ok: true, json: async () => ({ cache: "t" }) };
  };
  const bilan = await envoyer([vente("a"), vente("b")], { journal, site: SITE, adresse: "https://s/api/send", fetch: fetchFaux });
  assert.equal(appels.length, 1);
  assert.deepEqual(bilan, { envoyees: 1, deja: 1, ecartees: 0 });
  assert.deepEqual(JSON.parse(readFileSync(journal, "utf8")), ["a", "b"]);
});

test("un refus du serveur arrête l'envoi sans noter la vente", async () => {
  const journal = join(dossier(), "envoyes.json");
  const fetchFaux = async () => ({ ok: false, status: 400, text: async () => "Website not found." });
  await assert.rejects(envoyer([vente("a")], { journal, site: SITE, adresse: "https://s/api/send", fetch: fetchFaux }), /400/);
  assert.deepEqual(JSON.parse(readFileSync(journal, "utf8")), []);
});

test("une réponse « robot » compte comme un échec", async () => {
  const journal = join(dossier(), "envoyes.json");
  const fetchFaux = async () => ({ ok: true, json: async () => ({ beep: "boop" }) });
  await assert.rejects(envoyer([vente("a")], { journal, site: SITE, adresse: "https://s/api/send", fetch: fetchFaux }), /robot/);
});
