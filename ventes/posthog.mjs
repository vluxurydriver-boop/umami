// Envoi d'une vente à PostHog (projet commun des sites, région UE), à sa vraie date.
// La clé est la clé publique d'écriture déjà présente dans mesure.js sur les sites : elle ne lit rien.
import { createHash } from "node:crypto";

export const ADRESSE_POSTHOG = "https://eu.i.posthog.com/i/v0/e/";
const CLE_PUBLIQUE = "phc_kEGRN5MCicrfSdhwtzNu54oznRGC3wycigdT5j2ZuAu9";
// Un seul « visiteur » technique, sans fiche personne : les ventes ne sont pas des visites.
const EMETTEUR = "releves-ventes";
// Plus court que la durée au-delà de laquelle un verrou d'envoi passe pour abandonné (envoi.mjs).
const DELAI_ENVOI_MS = 30 * 1000;

/** Identifiant stable tiré de l'id de la vente : un renvoi porte le même, PostHog peut le dédoublonner. */
export function uuidDe(id) {
  const h = createHash("sha256").update(id).digest("hex");
  const variante = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variante}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function chargePosthog(vente) {
  const proprietes = { ...vente.details, chemin: vente.chemin, vente_id: vente.id, $process_person_profile: false };
  if (vente.montant !== null) Object.assign(proprietes, { revenue: vente.montant, currency: vente.devise });
  return {
    api_key: CLE_PUBLIQUE,
    event: vente.nom,
    distinct_id: EMETTEUR,
    uuid: uuidDe(vente.id),
    timestamp: `${vente.date}T12:00:00Z`,
    properties: proprietes,
  };
}

export async function posterPosthog(vente, options = {}) {
  await posterChargePosthog(chargePosthog(vente), vente.id, options);
}

/** Événement technique (sans fiche personne) : `nom`, `proprietes`, émetteur et date ISO. */
export function chargeEvenement({ nom, proprietes, emetteur, horodatage }) {
  return {
    api_key: CLE_PUBLIQUE,
    event: nom,
    distinct_id: emetteur,
    timestamp: horodatage,
    properties: { ...proprietes, $process_person_profile: false },
  };
}

export async function posterChargePosthog(charge, libelle, { fetch = globalThis.fetch, adresse = ADRESSE_POSTHOG } = {}) {
  const rep = await fetch(adresse, {
    method: "POST",
    signal: AbortSignal.timeout(DELAI_ENVOI_MS),
    headers: { "content-type": "application/json" },
    body: JSON.stringify(charge),
  });
  if (!rep.ok) throw new Error(`PostHog a refusé ${libelle} : ${rep.status} ${await rep.text()}`);
}
