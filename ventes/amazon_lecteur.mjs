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

/**
 * Toujours un vrai Chrome à fenêtre : sans fenêtre (headless), Amazon redemande le mot de passe
 * (vu du 08 au 11/12/2026). Hors connexion, la fenêtre s'ouvre hors de l'écran. Le profil garde la dernière
 * position : la connexion force donc 0,0, sinon sa fenêtre resterait presque entièrement hors de l'écran.
 * L'identité du navigateur n'est jamais maquillée : ce serait contourner l'anti-robot d'Amazon.
 */
export function optionsChrome({ visible }) {
  return {
    channel: "chrome",
    headless: false,
    args: [visible ? "--window-position=0,0" : "--window-position=-3000,-3000"],
    viewport: { width: 1400, height: 1000 },
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
  };
}

export async function ouvrir({ visible }) {
  mkdirSync(PROFIL, { recursive: true });
  const navigateur = await chromium.launchPersistentContext(PROFIL, optionsChrome({ visible }));
  // Une réduction ratée ne bloque pas le relevé (la fenêtre reste hors écran), et le navigateur reste à fermer par l'appelant.
  if (!visible) await reduire(navigateur).catch((erreur) => console.log(`fenêtre non réduite : ${erreur.message}`));
  return navigateur;
}

/** Réduit la fenêtre hors écran dans la barre des tâches : elle rend le clavier à la fenêtre d'avant (mesuré le 11/12/2026). */
async function reduire(navigateur) {
  const page = navigateur.pages()[0] ?? (await navigateur.newPage());
  const session = await navigateur.newCDPSession(page);
  try {
    const { windowId } = await session.send("Browser.getWindowForTarget");
    await session.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } });
  } finally {
    await session.detach();
  }
}

/** Vrai si Amazon montre sa page de connexion au lieu du tableau. */
export function pageDeConnexion(adresse) {
  return /\/ap\/signin|\/ap\/mfa|\/ap\/cvf/.test(adresse);
}

/**
 * Où en est la page Gains. L'adresse seule ne prouve rien : elle vaut un instant la page Gains avant qu'Amazon
 * renvoie vers sa connexion (vu le 10/12/2026). Seul le tableau affiché prouve que la session tient.
 */
export function etatPageGains({ adresse, tableauVisible }) {
  if (pageDeConnexion(adresse)) return "connexion";
  return tableauVisible ? "tableau" : "attente";
}

const ATTENTE_CONNEXION_MS = 10 * 60_000;
const ATTENTE_PAGE_MS = 60_000;
const RELANCE_ONGLET_MS = 15_000;
const DECONNECTE = "Amazon déconnecté (relancer : node ventes/amazon_lecteur.mjs --connexion)";

const enteteTableau = (page) => page.locator("table th", { hasText: "Clics" }).first();
/** Onglet « Gains » du rapport : depuis le 23/12/2026, Amazon ouvre la page sur « Total », qui n'a pas de tableau par jour. */
const ongletGains = (page) => page.locator("#ac-report-commission");

/**
 * Attend le tableau Gains, en ouvrant son onglet si Amazon en montre un autre ; s'arrête dès qu'Amazon demande la
 * connexion, sans attendre la fin du délai, sauf avec `connexionPermise` (Valentin est en train de se connecter).
 */
export async function attendreTableau(page, delaiMs = ATTENTE_PAGE_MS, { connexionPermise = false, relanceMs = RELANCE_ONGLET_MS } = {}) {
  const limite = Date.now() + delaiMs;
  let prochainClic = 0;
  for (;;) {
    const tableauVisible = await enteteTableau(page).isVisible().catch(() => false);
    const etat = etatPageGains({ adresse: page.url(), tableauVisible });
    if (etat === "tableau") return;
    if (etat === "connexion" && !connexionPermise) throw new Error(DECONNECTE);
    // Un clic trop tôt reste sans effet : on le refait, mais espacé, car chaque clic relance le chargement du tableau.
    if (etat === "attente" && Date.now() >= prochainClic && (await ongletGains(page).isVisible().catch(() => false))) {
      const clique = await ongletGains(page).click({ timeout: 5000 }).then(() => true, () => false);
      if (clique) prochainClic = Date.now() + relanceMs;
    }
    if (Date.now() >= limite) throw new Error(`tableau Gains absent après ${delaiMs / 1000} s (adresse : ${page.url().split("?")[0]})`);
    await page.waitForTimeout(500);
  }
}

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
    // Le tableau lui-même, pas l'adresse : la fenêtre se fermait avant que Valentin ait pu se connecter.
    await attendreTableau(page, ATTENTE_CONNEXION_MS, { connexionPermise: true });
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

/** Capture de réglage, fenêtre hors écran : capture même si le tableau a changé, c'est à ça qu'elle sert. */
async function explorer(dossier) {
  const navigateur = await ouvrir({ visible: false });
  try {
    const page = navigateur.pages()[0] ?? (await navigateur.newPage());
    await page.goto(PAGE_GAINS, { waitUntil: "domcontentloaded", timeout: ATTENTE_PAGE_MS });
    await attendreTableau(page).catch((erreur) => {
      if (erreur.message === DECONNECTE) throw erreur;
      console.log(`${erreur.message} : capture quand même`);
    });
    console.log(`adresse : ${page.url().split("?")[0]}`);
    await capturer(page, dossier);
  } finally {
    await navigateur.close();
  }
}

export const CODES = ["cadeaufute-21", "gtainside01-21", "vlmedia0d-21", "pokeinside-21"];
const PAUSE_MAJ_MS = 4000;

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
    await attendreTableau(page);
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
