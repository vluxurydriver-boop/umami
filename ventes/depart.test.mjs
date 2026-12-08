import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decider, jourParis, principal } from "./depart.mjs";

// 15 h à Paris.
const MAINTENANT = new Date("2026-12-01T14:00:00Z");
const JOUR = "2026-12-01";
const ilYA = (minutes) => new Date(MAINTENANT.getTime() - minutes * 60_000).toISOString();

test("le jour est celui de Paris, même quand il est encore la veille en UTC", () => {
  assert.equal(jourParis(new Date("2026-11-30T23:30:00Z")), JOUR);
});

test("sans relevé du jour, Claude peut partir et l'essai est compté", () => {
  const r = decider({ maintenant: MAINTENANT, dateReleve: "2026-11-30", essais: [] });
  assert.deepEqual(r, { partir: true, essais: [MAINTENANT.toISOString()] });
});

test("relevé du jour déjà fait : Claude n'est pas appelé", () => {
  assert.equal(decider({ maintenant: MAINTENANT, dateReleve: JOUR, essais: [] }).partir, false);
});

test("une fois par semaine : rien ne part 6 jours après le relevé, il repart le 7e jour", () => {
  const partir = (dateReleve) => decider({ maintenant: MAINTENANT, dateReleve, essais: [], tousLes: 7 }).partir;
  assert.equal(partir(JOUR), false);
  assert.equal(partir("2026-11-25"), false);
  assert.equal(partir("2026-11-24"), true);
  assert.equal(partir(null), true);
  assert.equal(partir("illisible"), true);
});

test("pas deux essais en moins d'une heure, ni plus de 3 par jour", () => {
  const partir = (essais) => decider({ maintenant: MAINTENANT, dateReleve: null, essais }).partir;
  assert.equal(partir([ilYA(59)]), false);
  assert.equal(partir([ilYA(60)]), true);
  assert.equal(partir([ilYA(240), ilYA(120)]), true);
  assert.equal(partir([ilYA(300), ilYA(240), ilYA(120)]), false);
});

test("2 essais au plus avant midi : le 3e reste pour l'après-midi", () => {
  const essais = ["2026-12-01T06:15:00.000Z", "2026-12-01T07:20:00.000Z"];
  const a = (heure) => decider({ maintenant: new Date(`2026-12-01T${heure}:00Z`), dateReleve: null, essais }).partir;
  assert.equal(a("10:59"), false);
  assert.equal(a("11:00"), true);
});

test("rien ne part entre 23 h et 6 h, heure de Paris", () => {
  const a = (date) => decider({ maintenant: new Date(date), dateReleve: null, essais: [] }).partir;
  assert.equal(a("2026-12-01T21:59:00Z"), true);
  assert.equal(a("2026-12-01T22:00:00Z"), false);
  assert.equal(a("2026-12-01T23:30:00Z"), false);
  assert.equal(a("2026-12-01T04:59:00Z"), false);
  assert.equal(a("2026-12-01T05:00:00Z"), true);
});

test("les essais de la veille ne comptent plus dans les 3 du jour", () => {
  const veille = [ilYA(1500), ilYA(1400), ilYA(1300)];
  assert.deepEqual(decider({ maintenant: MAINTENANT, dateReleve: null, essais: veille }), {
    partir: true,
    essais: [MAINTENANT.toISOString()],
  });
});

test("une date d'essai illisible ou dans le futur ne bloque pas les relevés", () => {
  assert.equal(decider({ maintenant: MAINTENANT, dateReleve: null, essais: ["abc", ilYA(-600), 12] }).partir, true);
});

// L'heure est fixée : ces tests passent aussi la nuit, quand aucun relevé ne part.
function dossier(t) {
  const d = mkdtempSync(join(tmpdir(), "depart-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const releve = join(d, "releve.json");
  const essais = join(d, "essais.json");
  return { releve, essais, lancer: () => principal([releve, essais], MAINTENANT) };
}

test("codes pour les lanceurs : 0 puis 2 (essai trop récent)", (t) => {
  const { essais, lancer } = dossier(t);
  assert.equal(lancer(), 0);
  assert.equal(JSON.parse(readFileSync(essais, "utf8")).length, 1);
  assert.equal(lancer(), 2);
});

test("--tous-les 7 : un relevé de 3 jours suffit (code 2) ; une valeur invalide est refusée", (t) => {
  const { releve, essais } = dossier(t);
  writeFileSync(releve, JSON.stringify({ date: "2026-11-28" }));
  assert.equal(principal([releve, essais, "--tous-les", "7"], MAINTENANT), 2);
  assert.equal(principal([releve, essais], MAINTENANT), 0);
  assert.throws(() => principal([releve, essais, "--tous-les", "0"], MAINTENANT), /nombre entier/);
  assert.throws(() => principal([releve, essais, "--tous-les"], MAINTENANT), /nombre entier/);
  assert.throws(() => principal([releve, essais, "--tous-le", "7"], MAINTENANT), /option inconnue : --tous-le 7/);
});

test("relevé du jour présent : code 2 et aucun essai compté", (t) => {
  const { releve, essais, lancer } = dossier(t);
  writeFileSync(releve, JSON.stringify({ date: JOUR }));
  assert.equal(lancer(), 2);
  assert.equal(existsSync(essais), false);
});

test("fichiers abîmés : le relevé repart et le compteur est réécrit", (t) => {
  const { releve, essais, lancer } = dossier(t);
  writeFileSync(releve, "{");
  writeFileSync(essais, "pas du json");
  assert.equal(lancer(), 0);
  assert.equal(JSON.parse(readFileSync(essais, "utf8")).length, 1);
});

test("compteur impossible à écrire : erreur, Claude ne part pas sans limite", (t) => {
  const { releve } = dossier(t);
  assert.throws(() => principal([releve, join(releve, "absent", "essais.json")], MAINTENANT));
});

test("ligne de commande : une erreur donne le code 1 et un message, un refus est silencieux", (t) => {
  const script = fileURLToPath(new URL("./depart.mjs", import.meta.url));
  const lancer = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  const erreur = lancer();
  assert.equal(erreur.status, 1);
  assert.match(erreur.stderr, /Départ refusé/);
  const { releve, essais } = dossier(t);
  writeFileSync(releve, JSON.stringify({ date: jourParis(new Date()) }));
  const refus = lancer(releve, essais);
  assert.equal(refus.status, 2);
  assert.equal(refus.stdout + refus.stderr, "");
});
