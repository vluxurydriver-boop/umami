import assert from "node:assert/strict";
import { test } from "node:test";
import { attendreTableau, etatPageGains, optionsChrome, pageDeConnexion, verifierTableau } from "./amazon_lecteur.mjs";

const ENTETE = ["Date", "Clics", "Articles commandés", "Total des revenus"];

test("un tableau complet passe tel quel", () => {
  const tableau = { entete: ENTETE, lignes: [["2026-12-06", "2", "0", "€0,00"], ["2026-12-05", "1", "0", "€0,00"]] };
  assert.deepEqual(verifierTableau(tableau, "(Affichage de 1 - 2 articles)"), tableau);
});

test("« Aucune donnée trouvée » donne un tableau vide accepté", () => {
  const tableau = { entete: ENTETE, lignes: [["Aucune donnée trouvée"]] };
  assert.deepEqual(verifierTableau(tableau, null), tableau);
});

test("des lignes manquantes par rapport à l'annonce font échouer le relevé", () => {
  const tableau = { entete: ENTETE, lignes: [["2026-12-06", "2", "0", "€0,00"]] };
  assert.throws(() => verifierTableau(tableau, "(Affichage de 1 - 17 articles)"), /1 lignes lues sur 17/);
});

test("une colonne disparue fait échouer le relevé", () => {
  assert.throws(() => verifierTableau({ entete: ["Date", "Clics"], lignes: [] }, null), /Total des revenus/);
});

test("le refus d'Amazon affiché fait échouer le relevé", () => {
  const tableau = { entete: ENTETE, lignes: [["Nous ne sommes actuellement pas en mesure de fournir les données demandées."]] };
  assert.throws(() => verifierTableau(tableau, null), /Amazon refuse/);
});

test("un tableau tous codes sans aucun jour fait échouer le relevé", () => {
  const tableau = { entete: ENTETE, lignes: [["Aucune donnée trouvée"]] };
  assert.throws(() => verifierTableau(tableau, null, { complet: true }), /aucun jour/);
});

test("un tableau tous codes sans ligne « Affichage » fait échouer le relevé", () => {
  const tableau = { entete: ENTETE, lignes: [["2026-12-06", "2", "0", "€0,00"]] };
  assert.throws(() => verifierTableau(tableau, null, { complet: true }), /Affichage/);
  assert.deepEqual(verifierTableau(tableau, "(Affichage de 1 - 1 articles)", { complet: true }), tableau);
  // Espaces insécables, comme sur la page d'Amazon.
  assert.deepEqual(verifierTableau(tableau, "(Affichage de 1 - 1 articles)", { complet: true }), tableau);
});

test("les pages de connexion Amazon sont reconnues", () => {
  assert.equal(pageDeConnexion("https://www.amazon.fr/ap/signin?openid.mode=checkid_setup"), true);
  assert.equal(pageDeConnexion("https://www.amazon.fr/ap/mfa?arb=1"), true);
  assert.equal(pageDeConnexion("https://partenaires.amazon.fr/p/reporting/earnings"), false);
});

test("page Gains : l'adresse seule ne prouve pas la session, la connexion l'emporte sur tout", () => {
  const gains = "https://partenaires.amazon.fr/p/reporting/earnings";
  const connexion = "https://www.amazon.fr/ap/signin?openid.mode=checkid_setup";
  // Amazon affiche l'adresse Gains un instant avant de renvoyer vers sa connexion (10/12/2026).
  assert.equal(etatPageGains({ adresse: gains, tableauVisible: false }), "attente");
  assert.equal(etatPageGains({ adresse: gains, tableauVisible: true }), "tableau");
  assert.equal(etatPageGains({ adresse: connexion, tableauVisible: false }), "connexion");
  assert.equal(etatPageGains({ adresse: connexion, tableauVisible: true }), "connexion");
});

/** Fausse page Gains : le tableau n'apparaît qu'une fois l'onglet « Gains » ouvert, sauf s'il est déjà là. */
function faussePage({ tableau = false, clicsRates = 0, clicsSansEffet = 0, toursDeConnexion = 0 } = {}) {
  const page = {
    clics: 0,
    url: () => (toursDeConnexion-- > 0 ? "https://www.amazon.fr/ap/signin" : "https://partenaires.amazon.fr/p/reporting/earnings"),
    waitForTimeout: async () => {},
    locator: (selecteur) => {
      if (selecteur !== "#ac-report-commission") return { first: () => ({ isVisible: async () => tableau }) };
      return {
        isVisible: async () => true,
        click: async () => {
          page.clics += 1;
          if (page.clics <= clicsRates) throw new Error("clic raté");
          if (page.clics > clicsSansEffet) tableau = true;
        },
      };
    },
  };
  return page;
}

test("page ouverte sur « Total » : l'onglet « Gains » est ouvert une fois, même après un clic raté", async () => {
  const total = faussePage();
  await attendreTableau(total, 1000);
  assert.equal(total.clics, 1);
  const rate = faussePage({ clicsRates: 1 });
  await attendreTableau(rate, 1000);
  assert.equal(rate.clics, 2);
});

test("un clic trop tôt, sans effet, est refait", async () => {
  const lente = faussePage({ clicsSansEffet: 1 });
  await attendreTableau(lente, 1000, { relanceMs: 0 });
  assert.equal(lente.clics, 2);
});

test("page de connexion : le relevé s'arrête, le mode --connexion attend puis ouvre l'onglet", async () => {
  await assert.rejects(attendreTableau(faussePage({ toursDeConnexion: 3 }), 1000), /déconnecté/);
  const connexion = faussePage({ toursDeConnexion: 3 });
  await attendreTableau(connexion, 1000, { connexionPermise: true });
  assert.equal(connexion.clics, 1);
});

test("page déjà sur « Gains » : aucun clic", async () => {
  const gains = faussePage({ tableau: true });
  await attendreTableau(gains, 1000);
  assert.equal(gains.clics, 0);
});

test("Chrome : jamais sans fenêtre, jamais d'identité maquillée", () => {
  for (const visible of [true, false]) {
    const options = optionsChrome({ visible });
    // Sans fenêtre, Amazon redemande le mot de passe (08 au 11/12/2026).
    assert.equal(options.headless, false);
    assert.equal(options.userAgent, undefined);
  }
  // La connexion force 0,0 : le profil garde la position hors écran du dernier relevé.
  assert.deepEqual(optionsChrome({ visible: true }).args, ["--window-position=0,0"]);
  assert.match(optionsChrome({ visible: false }).args.join(" "), /--window-position=-\d+,-\d+/);
});
