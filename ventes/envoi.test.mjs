import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compteursAssets, ventesAssets, charge, envoyer, invalide } from "./envoi.mjs";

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

test("deux envois lancés en même temps ne postent chaque vente qu'une fois", async () => {
  const journal = join(dossier(), "envoyes.json");
  const appels = [];
  const fetchLent = async (url, init) => {
    appels.push(JSON.parse(init.body).payload.data);
    await new Promise((fin) => setTimeout(fin, 50));
    return { ok: true, json: async () => ({ cache: "t" }) };
  };
  const options = { journal, site: SITE, adresse: "https://s/api/send", fetch: fetchLent };
  await Promise.all([envoyer([vente("a"), vente("b")], options), envoyer([vente("a"), vente("b")], options)]);
  assert.equal(appels.length, 2);
  assert.deepEqual(JSON.parse(readFileSync(journal, "utf8")).sort(), ["a", "b"]);
  assert.equal(existsSync(`${journal}.verrou`), false);
});

test("un verrou abandonné depuis plus de 10 minutes est repris", async () => {
  const journal = join(dossier(), "envoyes.json");
  writeFileSync(`${journal}.verrou`, "");
  const vieux = new Date(Date.now() - 11 * 60 * 1000);
  utimesSync(`${journal}.verrou`, vieux, vieux);
  const fetchFaux = async () => ({ ok: true, json: async () => ({ cache: "t" }) });
  const bilan = await envoyer([vente("a")], { journal, site: SITE, adresse: "https://s/api/send", fetch: fetchFaux });
  assert.equal(bilan.envoyees, 1);
});

test("chaque envoi porte un délai maximal", async () => {
  const journal = join(dossier(), "envoyes.json");
  let signal = null;
  const fetchFaux = async (url, init) => {
    signal = init.signal;
    return { ok: true, json: async () => ({ cache: "t" }) };
  };
  await envoyer([vente("a")], { journal, site: SITE, adresse: "https://s/api/send", fetch: fetchFaux });
  assert.ok(signal instanceof AbortSignal);
});

const HISTORIQUE = [
  "releve,pack,site,vues,telechargements,collections,notes,paiements",
  "2026-12-07,Fantasy,itch.io,21,0,0,0,",
  "2026-12-07,Urbain,itch.io,8,0,1,0,",
  "2026-12-07,Fantasy,CGTrader,6,,,,",
  "2026-12-08,Fantasy,itch.io,30,2,0,0,1",
  "2026-12-08,Urbain,itch.io,8,0,1,0,0",
  "2026-12-08,Fantasy,CGTrader,9,,,,",
].join("\n");

test("les compteurs d'assets envoient ce qui a bougé depuis le relevé précédent", () => {
  const evenements = compteursAssets(HISTORIQUE);
  assert.deepEqual(evenements.map((e) => [e.id, e.details]), [
    ["assets-jour:2026-12-08:itch.io:Fantasy@30/2/1/0", { pack: "Fantasy", site: "itch.io", vues: 9, telechargements: 2, collections: 0 }],
    ["assets-jour:2026-12-08:CGTrader:Fantasy@9///", { pack: "Fantasy", site: "CGTrader", vues: 3 }],
  ]);
  const [e] = evenements;
  assert.equal(e.nom, "assets-jour");
  assert.equal(e.chemin, "/assets/itchio");
  assert.equal(e.montant, null);
  assert.equal(invalide(e), null);
});

test("le premier relevé sert de départ et n'envoie rien", () => {
  assert.deepEqual(compteursAssets(HISTORIQUE.split("\n").slice(0, 4).join("\n")), []);
  assert.deepEqual(compteursAssets(""), []);
});

test("un relevé refait le même jour n'envoie que le supplément", () => {
  const deja = ["assets-jour:2026-12-08:itch.io:Fantasy@25/1/0/0"];
  const itch = compteursAssets(HISTORIQUE, deja).find((e) => e.details.site === "itch.io");
  assert.equal(itch.id, "assets-jour:2026-12-08:itch.io:Fantasy@30/2/1/0");
  assert.deepEqual(itch.details, { pack: "Fantasy", site: "itch.io", vues: 5, telechargements: 1, paiements: 1, collections: 0 });
  const tout = ["assets-jour:2026-12-08:itch.io:Fantasy@30/2/1/0", "assets-jour:2026-12-08:CGTrader:Fantasy@9///"];
  assert.deepEqual(compteursAssets(HISTORIQUE, tout), []);
});

test("un compteur en baisse compte pour zéro", () => {
  const baisse = ["releve,pack,site,vues,telechargements,collections,notes,paiements", "2026-12-07,Nature,itch.io,5,3,0,0,0", "2026-12-08,Nature,itch.io,7,1,0,0,0"].join("\n");
  const [e] = compteursAssets(baisse);
  assert.deepEqual(e.details, { pack: "Nature", site: "itch.io", vues: 2, telechargements: 0, paiements: 0, collections: 0 });
});

const ENTETE_COMPTEURS = "releve,pack,site,vues,telechargements,collections,notes,paiements";

test("une ligne Fab notée 0 un jour ne fait pas repartir tout le cumul le lendemain", () => {
  const historique = [ENTETE_COMPTEURS, "2026-12-07,Échantillon gratuit,Fab,,14,0,,", "2026-12-08,Échantillon gratuit,Fab,,0,0,,", "2026-12-09,Échantillon gratuit,Fab,,15,0,,"].join("\n");
  const evenements = compteursAssets(historique);
  assert.deepEqual(evenements.map((e) => [e.date, e.details.telechargements]), [["2026-12-09", 1]]);
});

test("un envoi du matin sans paiements ne fait pas perdre le paiement du soir", () => {
  const historique = [ENTETE_COMPTEURS, "2026-12-07,Fantasy,itch.io,21,0,0,0,1", "2026-12-08,Fantasy,itch.io,30,2,0,0,2"].join("\n");
  const [e] = compteursAssets(historique, ["assets-jour:2026-12-08:itch.io:Fantasy@25/0//0"]);
  assert.deepEqual(e.details, { pack: "Fantasy", site: "itch.io", vues: 5, telechargements: 2, paiements: 1, collections: 0 });
});
