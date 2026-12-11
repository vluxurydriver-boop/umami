# REVIEW.md — vllv-stats

Copie d'Umami (stats.vllvapps.fr) pour les sites de VLLV Apps. Le code d'Umami lui-même n'est pas relu : seul ce qu'on ajoute l'est.

## Ce qui est un bug ici

- Une vente envoyée deux fois à Umami (`/api/send` ne dédoublonne pas) : identifiant instable, journal écrit avant l'envoi réussi, journal perdu.
- Une vente perdue : écartée à tort, ou notée dans le journal alors qu'Umami l'a refusée.
- Un revenu compté deux fois (total du jour Amazon + détail par code) ou dans la mauvaise devise.
- Une mauvaise date : Umami reçoit `timestamp` en secondes ; un jour décalé par le fuseau horaire.
- Un nombre Amazon mal lu (virgule décimale, `€`, `~` estimation, `-` masqué).

## Zones sensibles

- `ventes/` : envoi des ventes (assets, Amazon) au site « Ventes ».
- Le dépôt est public : jamais de vente, de journal ni de secret commité (`ventes/donnees/` est ignoré).

## Limites connues (ne pas signaler)

- Une réponse d'Umami perdue après l'enregistrement (coupure réseau) laisse la vente hors du journal : elle repartira. Inhérent à `/api/send`.
- Ventes d'assets : seul l'écart de total par jour, site et pack part. Un remboursement (total en baisse) n'est pas retiré d'Umami.
- Compteurs d'assets (`compteursAssets`, événement `assets-jour`) : seul ce qui dépasse le plus haut cumul déjà vu ou déjà envoyé part, compteur par compteur. Voulu : une ligne Fab absente notée 0 ne fait pas repartir tout le cumul. Conséquences acceptées : une collection retirée puis remise compte 0 ; une lecture fausse vers le haut, une fois envoyée, bloque ce compteur jusqu'à ce que le vrai cumul la dépasse. Dans ce cas, retirer l'identifiant `assets-jour:…@…` fautif de `donnees/envoyes-assets.json` et de `envoyes-assets-posthog.json` (corriger l'historique seul ne suffit pas).

## Ne pas signaler

- La lecture d'Amazon passe par le tableau affiché, pas par son JSON interne (choix voulu).
- Les ventes d'assets sont en USD et Amazon en EUR : c'est voulu, le tableau de bord les sépare.

## À ignorer

- Tout le code d'Umami hors `ventes/`, `REVIEW.md`, `.gitignore`.

## Départ des relevés (`ventes/depart.mjs`)

- Bug : Claude appelé alors que le relevé est encore valable (du jour pour Amazon ; de moins de 7 jours pour les ventes 3D, `--tous-les 7`), ou plus de 3 fois par jour.
- Bug : `--tous-les 7` du lanceur des ventes 3D et `VENTES_TOUS_LES` du veilleur qui divergent (le veilleur alerterait à tort, ou jamais).
- Bug : un lanceur qui s'arrête sur une erreur sans prévenir. Les tâches passent par `conhost --headless`, qui rend toujours 0 : le code affiché par Windows ne prouve rien.
- Bug : un test qui dépend de l'heure du PC (les relevés ne partent qu'entre 6 h et 23 h).
- Envois ratés : Amazon et les ventes 3D renvoient seuls à chaque départ refusé (code 2), sans rouvrir la page ni rappeler Claude, tant que leur dernier relevé est là.

## Relevé Amazon par script (`ventes/amazon_lecteur.mjs`)

- Bug : un relevé vide ou incomplet écrit comme réussi (le veilleur ne préviendrait plus). Le tableau tous codes exige au moins un jour et la ligne « Affichage de 1 - N articles ».
- Bug : croire la session ouverte parce que l'adresse est celle de la page Gains : Amazon l'affiche un instant avant de renvoyer vers sa connexion (10/12/2026). Attendre le tableau, pas l'adresse (`attendreTableau`).
- Bug : ouvrir Chrome sans fenêtre (headless) : Amazon redemande le mot de passe (08 au 11/12/2026). Le relevé ouvre une vraie fenêtre, placée hors de l'écran.
- Bug : la fenêtre du relevé qui prend le clavier (mesuré le 11/12/2026, lancement depuis une appli au premier plan) : elle est réduite dès l'ouverture, et une réduction ratée ne doit ni bloquer le relevé ni laisser Chrome ouvert (le profil resterait verrouillé).
- Décision : ne jamais maquiller l'identité du navigateur (user agent) pour passer : ce serait contourner l'anti-robot d'Amazon.
- Bug : lire les lignes cachées du tableau (« Aucune donnée », « pas en mesure », « session expirée » sont toujours dans la page) ; seules les lignes visibles comptent.
- Décision : tout ou rien. Un code illisible fait échouer le relevé entier ; le relevé suivant couvre 30 jours.
- Décision : « Aucune donnée trouvée » par code est normal (Amazon masque le détail quand le trafic est faible).
- Décision : aucun mot de passe dans le code ; Valentin se connecte dans le profil `ventes/donnees/chrome-amazon` (hors git). Ne jamais lire le JSON interne ni le jeton d'Amazon.
- `ventes/` est exclu du workspace pnpm (`pnpm-workspace.yaml`) : son `package.json` sinon casse `--frozen-lockfile` sur Vercel et Docker.
- `.vercelignore` et `.dockerignore` excluent `ventes/` : Vercel CLI ignore `.gitignore`, le profil Chrome connecté partirait à chaque envoi. Tout nouveau fichier privé hors git doit y être couvert.

## Veilleur (`ventes/veilleur.mjs`)

- Bug : un envoi annexe (PostHog, mémoire `donnees/derniers-releves.json`) qui empêche ou retarde le check-in Sentry : c'est lui qui déclenche l'alerte.
- Bug : la date du dernier relevé réussi perdue après un essai raté (le lanceur efface le relevé avant chaque essai) : la mémoire garde la plus récente, date future écartée.
- Bug : la soluce cherchée dans la seule copie locale du dépôt GTA : depuis le 08/12 elle est commitée par GitHub Actions, lire origin/main après un fetch.
- Bug : un envoi raté non nommé dans le journal (« fetch failed » seul ne dit pas lequel).
- Bug : deux tâches Windows qui écrivent dans le même journal par `>>` : la 2e ne démarre pas (fichier verrouillé), et un veilleur qui ne démarre pas déclenche une fausse alerte « manqué ». Le passage horaire `--etat` (tâche « Etat releves ») a son propre journal, `donnees/journal-etat.txt` (11/12/2026).
- Bug : avec `--etat`, un relevé déjà en retard (raté la veille) affiché « en attente » : seul un relevé dû aujourd'hui l'est (fait hier pour Amazon et la soluce, il y a 7 jours pile pour les ventes).
- Bug : `--etat` qui touche à Sentry (check-in ou erreur) : il ne sert qu'à l'affichage, l'alerte reste au passage de 20 h.
