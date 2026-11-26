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

## Ne pas signaler

- La lecture d'Amazon passe par le tableau affiché, pas par son JSON interne (choix voulu).
- Les ventes d'assets sont en USD et Amazon en EUR : c'est voulu, le tableau de bord les sépare.

## À ignorer

- Tout le code d'Umami hors `ventes/`, `REVIEW.md`, `.gitignore`.
