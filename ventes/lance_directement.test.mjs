// Le dossier s'ouvre aussi par le lien C:\Users\val-l\Projets → D:\Projets : comparer les URL du
// module et de process.argv[1] rendait les scripts muets (ni envoi ni erreur) par ce lien.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ici = dirname(fileURLToPath(import.meta.url));

test("envoi.mjs lancé par un lien de dossier s'exécute", () => {
  const dossier = mkdtempSync(join(tmpdir(), "lien-"));
  const lien = join(dossier, "ventes");
  symlinkSync(ici, lien, "junction");
  const resultat = spawnSync(process.execPath, [join(lien, "envoi.mjs")], { encoding: "utf8" });
  rmSync(lien);
  rmSync(dossier, { recursive: true, force: true });
  assert.equal(resultat.status, 2);
  assert.match(resultat.stderr, /Usage/);
});

test("aucun script ne compare process.argv[1] à son URL", () => {
  const fautifs = readdirSync(ici)
    .filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))
    .filter((f) => /process\.argv\[1\]/.test(readFileSync(join(ici, f), "utf8")) && f !== "lance_directement.mjs");
  assert.deepEqual(fautifs, [], "utiliser lanceDirectement(import.meta.url) de ventes/lance_directement.mjs");
});
