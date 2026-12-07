// Relevé Amazon Partenaires sans Claude ni extension : un Chrome réservé à ce relevé lit le tableau Gains.
// Profil Chrome : ventes/donnees/chrome-amazon (hors git). Valentin s'y connecte lui-même ; aucun mot de passe ici.
// Usage :
//   node ventes/amazon_lecteur.mjs --connexion [dossier]  fenêtre de connexion ; se ferme seule sur le tableau Gains
//   node ventes/amazon_lecteur.mjs --explorer <dossier>   capture la page Gains pour régler le lecteur
//   node ventes/amazon_lecteur.mjs <releve-amazon.json>   relevé du jour (tâche « Releve Amazon Partenaires »)
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { jourParis } from "./depart.mjs";
import { lanceDirectement } from "./lance_directement.mjs";

const ICI = dirname(fileURLToPath(import.meta.url));
export const PROFIL = join(ICI, "donnees", "chrome-amazon");
export const PAGE_GAINS = "https://partenaires.amazon.fr/p/reporting/earnings";

export function ouvrir({ visible }) {
  mkdirSync(PROFIL, { recursive: true });
  return chromium.launchPersistentContext(PROFIL, {
    channel: "chrome",
    headless: !visible,
    viewport: { width: 1400, height: 1000 },
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
  });
}

/** Vrai si Amazon montre sa page de connexion au lieu du tableau. */
export function pageDeConnexion(adresse) {
  return /\/ap\/signin|\/ap\/mfa|\/ap\/cvf/.test(adresse);
}

const ATTENTE_CONNEXION_MS = 10 * 60_000;

/** Noms (jamais les valeurs) des cookies Amazon gardés après fermeture : montre si « Rester connecté » a pris. */
async function cookiesDurables(navigateur) {
  return (await navigateur.cookies("https://www.amazon.fr"))
    .filter((cookie) => cookie.expires > 0)
    .map((cookie) => cookie.name)
    .sort();
}

/** Fenêtre visible : Valentin se connecte ; dès que le tableau Gains s'affiche, capture de réglage puis fermeture seule. */
async function connexion(dossier) {
  const navigateur = await ouvrir({ visible: true });
  try {
    const page = navigateur.pages()[0] ?? (await navigateur.newPage());
    await page.goto(PAGE_GAINS);
    console.log("Connecte-toi dans la fenêtre (cocher « Rester connecté ») ; elle se fermera seule sur le tableau Gains.");
    await page.waitForURL((adresse) => adresse.href.startsWith(PAGE_GAINS), { timeout: ATTENTE_CONNEXION_MS });
    console.log(`connecté ; cookies durables : ${(await cookiesDurables(navigateur)).join(", ")}`);
    if (dossier) await capturer(page, dossier);
  } finally {
    await navigateur.close();
  }
}

async function capturer(page, dossier) {
  mkdirSync(dossier, { recursive: true });
  await page.waitForTimeout(8000);
  await page.screenshot({ path: join(dossier, "gains.png"), fullPage: true });
  const commandes = await page.evaluate(() =>
      [...document.querySelectorAll("button, [role=tab], [role=button], select, [role=combobox], a.a-button-text, span.a-button-text, label, h1, h2, h3, table th")]
        .filter((e) => e.offsetParent)
        .map((e) => ({ balise: e.tagName.toLowerCase(), role: e.getAttribute("role"), id: e.id || null, classe: String(e.className).slice(0, 80), texte: e.innerText.trim().replace(/\s+/g, " ").slice(0, 80) }))
        .filter((e) => e.texte),
    );
  writeFileSync(join(dossier, "commandes.json"), JSON.stringify(commandes, null, 1));
  console.log(`${commandes.length} commandes notées dans ${dossier}`);
}

/** Capture de réglage sans fenêtre : vérifie aussi que la connexion tient d'une fois sur l'autre. */
async function explorer(dossier) {
  const navigateur = await ouvrir({ visible: false });
  try {
    const page = navigateur.pages()[0] ?? (await navigateur.newPage());
    await page.goto(PAGE_GAINS, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3000);
    console.log(`adresse : ${page.url().split("?")[0]}`);
    if (pageDeConnexion(page.url())) throw new Error("Amazon déconnecté");
    await capturer(page, dossier);
  } finally {
    await navigateur.close();
  }
}

export const CODES = ["cadeaufute-21", "gtainside01-21", "vlmedia0d-21"];
const PAUSE_MAJ_MS = 4000;
const ATTENTE_PAGE_MS = 60_000;

/**
 * Contrôle un tableau lu : en-tête Amazon attendue, et toutes les lignes annoncées lues
 * (« Affichage de 1 - N articles » ; une ligne « Aucune donnée trouvée » donne 0 ligne datée, normal pour un code).
 * `complet` (tableau tous codes) : exige au moins un jour et la ligne « Affichage », sinon le relevé échoue
 * et le veilleur prévient, au lieu d'un fichier vide compté comme fait.
 */
export function verifierTableau({ entete, lignes }, annonce, { complet = false } = {}) {
  for (const colonne of ["Date", "Clics", "Total des revenus"]) {
    if (!entete.includes(colonne)) throw new Error(`colonne « ${colonne} » absente du tableau Amazon`);
  }
  const refus = lignes.flat().find((cellule) => /pas en mesure de fournir/i.test(cellule));
  if (refus) throw new Error(`Amazon refuse le tableau : ${refus.slice(0, 120)}`);
  const datees = lignes.filter((ligne) => /^\d{4}-\d{2}-\d{2}$/.test(ligne[0] ?? "")).length;
  // Amazon met des espaces insécables autour des nombres : \s les couvre.
  const attendu = /de\s+1\s*-\s*(\d+)\s+articles/.exec(annonce ?? "")?.[1];
  if (complet && datees === 0) throw new Error("aucun jour dans le tableau tous codes");
  if (complet && attendu === undefined) throw new Error(`ligne « Affichage de 1 - N articles » introuvable (lu : ${annonce})`);
  if (attendu !== undefined && Number(attendu) !== datees) {
    throw new Error(`${datees} lignes lues sur ${attendu} annoncées`);
  }
  return { entete, lignes };
}

/** Même lecture que le skill releve-amazon : le tableau visible du rapport, texte affiché seulement. */
async function lireTableauAffiche(page, options) {
  const lu = await page.evaluate(() => {
    const table = [...document.querySelectorAll("table")].find((t) => t.offsetParent && t.rows.length && t.rows[0].innerText.includes("Clics"));
    if (!table) return null;
    const cellules = (rangee) => [...rangee.cells].map((cellule) => cellule.innerText.trim().replace(/\s+/g, " "));
    // Le plus petit élément visible qui porte « (Affichage de … articles) », pas un de ses parents.
    const annonce = [...document.querySelectorAll("*")].filter((e) => e.offsetParent && /^\(Affichage\s+de/.test(e.innerText?.trim() ?? "")).at(-1)?.innerText ?? null;
    return { tableau: { entete: cellules(table.rows[0]), lignes: [...table.rows].slice(1).filter((rangee) => rangee.getClientRects().length > 0).map(cellules) }, annonce };
  });
  if (!lu) throw new Error("tableau Gains introuvable");
  return verifierTableau(lu.tableau, lu.annonce, options);
}

const menuSuivi = (page) =>
  page.locator('xpath=//label[contains(., "ID de Suivi")]/following::a[contains(@class, "a-popover-trigger")][1]').filter({ visible: true }).first();

/** Filtre « ID de Suivi » : `code` seul, ou tous les codes si `code` vaut null. */
async function filtrerSuivi(page, code) {
  await menuSuivi(page).click();
  const menu = page.locator(".a-popover:visible").last();
  await menu.locator("label", { hasText: /^Tout$/ }).waitFor();
  const tout = menu.locator('input[type=checkbox][value="all"]');
  // Cocher « Tout » coche tous les codes, le décocher les vide : on part donc de « Tout » coché.
  const caseTout = menu.locator("label", { hasText: /^Tout$/ });
  if (!(await tout.isChecked())) await caseTout.click();
  if (code !== null) {
    await caseTout.click();
    await menu.locator("label", { hasText: new RegExp(`^${code}$`) }).click();
  }
  await menu.getByText("Confirmer", { exact: true }).click();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(PAUSE_MAJ_MS);
  const affiche = (await menuSuivi(page).innerText()).trim();
  if (affiche !== (code ?? "Tout")) throw new Error(`filtre « ID de Suivi » sur « ${affiche} » au lieu de « ${code ?? "Tout"} »`);
}

const boutonGroupe = (page) =>
  page.locator('xpath=//label[contains(., "Grouper par")]/following::span[contains(@class, "a-button-text")][1]').filter({ visible: true }).first();

/** Amazon retient le dernier regroupement choisi : on remet « Date » si besoin, puis on vérifie. */
async function grouperParDate(page) {
  if ((await boutonGroupe(page).innerText()).trim() !== "Date") {
    await page.locator("select#ac-groupby-dropdown-container-reports-earnings-group-by").filter({ visible: true }).first().selectOption({ label: "Date" }, { force: true });
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(PAUSE_MAJ_MS);
  }
  const groupe = (await boutonGroupe(page).innerText()).trim();
  if (groupe !== "Date") throw new Error(`tableau groupé par « ${groupe} » au lieu de « Date »`);
}

async function releve(cheminSortie, maintenant = new Date()) {
  const navigateur = await ouvrir({ visible: false });
  try {
    const page = navigateur.pages()[0] ?? (await navigateur.newPage());
    await page.goto(PAGE_GAINS, { waitUntil: "domcontentloaded", timeout: ATTENTE_PAGE_MS });
    if (pageDeConnexion(page.url())) throw new Error("Amazon déconnecté (relancer : node ventes/amazon_lecteur.mjs --connexion)");
    await page.locator("table th", { hasText: "Clics" }).first().waitFor({ timeout: ATTENTE_PAGE_MS });
    await grouperParDate(page);
    // 30 jours tiennent sur une page de 100 lignes ; le contrôle des lignes annoncées vérifie qu'aucune ne manque.
    await page.selectOption("select#ac-report-overview-tbl-rowlimit", "100", { force: true });
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(PAUSE_MAJ_MS);
    // Tout ou rien : un code illisible fait échouer le relevé entier, le veilleur prévient le soir.
    const tout = await lireTableauAffiche(page, { complet: true });
    const codes = {};
    for (const code of CODES) {
      await filtrerSuivi(page, code);
      codes[code] = await lireTableauAffiche(page);
    }
    await filtrerSuivi(page, null);
    const sortie = { date: jourParis(maintenant), tout, codes };
    writeFileSync(cheminSortie, `${JSON.stringify(sortie, null, 1)}\n`);
    console.log(`relevé Amazon écrit : ${tout.lignes.length} jours, ${CODES.length} codes`);
  } finally {
    await navigateur.close();
  }
}

if (lanceDirectement(import.meta.url)) {
  const [mode, argument] = process.argv.slice(2);
  try {
    if (mode === "--connexion") await connexion(argument);
    else if (mode === "--explorer") await explorer(argument);
    else if (mode && !mode.startsWith("--")) await releve(mode);
    else throw new Error("mode inconnu (voir l'en-tête du fichier)");
  } catch (probleme) {
    console.error(`ÉCHEC : ${probleme.message}`);
    process.exitCode = 1;
  }
}
