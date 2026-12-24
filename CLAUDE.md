# vllv-stats

Copie d'Umami (stats.vllvapps.fr) pour les sites de VLLV Apps. Ce qu'on y ajoute vit dans `ventes/` : les scripts qui relèvent les ventes (assets, Amazon Partenaires) et les envoient aux statistiques. Le code d'Umami lui-même ne se modifie pas ici.

## Garde-fous

Ces lignes sont celles de `REVIEW.md`, mot pour mot.

- Le dépôt est public : jamais de vente, de journal ni de secret commité (`ventes/donnees/` est ignoré).
- Décision : aucun mot de passe dans le code ; Valentin se connecte dans le profil `ventes/donnees/chrome-amazon` (hors git). Ne jamais lire le JSON interne ni le jeton d'Amazon.
- `.vercelignore` et `.dockerignore` excluent `ventes/` : Vercel CLI ignore `.gitignore`, le profil Chrome connecté partirait à chaque envoi. Tout nouveau fichier privé hors git doit y être couvert.
- Décision : ne jamais maquiller l'identité du navigateur (user agent) pour passer : ce serait contourner l'anti-robot d'Amazon.
- Les tâches Windows lancent `ventes/` depuis la copie de travail : une modification en cours tourne déjà au relevé suivant, avant toute relecture.

Le dépôt est public : rien n'y part (commit envoyé, fichier neuf) sans l'accord de Valentin.

Le relevé Amazon lit le tableau Partenaires de Valentin (page Gains), dans le profil Chrome où il s'est connecté. Il n'ouvre aucune page du magasin Amazon.

## Travailler dans `ventes/`

- Avant de modifier un script : lire `REVIEW.md` (bugs par script, décisions et limites voulues).
- Tests : fichiers `ventes/*.test.mjs`, écrits pour `node:test` (`node --test` dans `ventes/`).
- `ventes/donnees/` (journaux, relevés, profil Chrome connecté) reste hors git : rien de ce dossier ne se recopie dans un fichier suivi.
