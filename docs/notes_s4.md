# Notes S4 — Robustesse HTTP

Binôme : Victor HABERT, Arthur COURCHAY.

**Résultats :** `verif_s03.mjs` 17/17, `verif_s04.mjs` 11/11. Les 24 requêtes de [`docs/scenarios.http`](scenarios.http) donnent les statuts attendus, même rejouées deux fois de suite sur la même base.

---

## Ce qui a été fait

| Comportement | Où | Preuve (`docs/scenarios.http`) |
|---|---|---|
| ETag `"ev-<id>-v<version>"` sur GET, POST et PATCH ; `app.set('etag', false)` | `api/src/etag.js`, `routes/events.js` | 2 |
| `If-None-Match` = ETag courant → `304` sans corps | `routes/events.js` | 8, 9 |
| `PATCH` sans `If-Match` → `428` | `routes/events.js` | 10 |
| `If-Match` périmé → `412`, avec l'ETag courant (en-tête `ETag` et champ `currentEtag`) | `services/events.js`, `errors.js` | 4, 12, 13 |
| Version vérifiée **dans** l'`UPDATE` (`WHERE id = ? AND version = ?`) | `services/events.js` | 3, 4 |
| Corps validé avant les préconditions (`422` même avec le bon ETag) | ordre des middlewares | 11 |
| `Idempotency-Key` : rejeu (même statut, `Location`, corps + `Idempotent-Replayed: true`) | `middleware/idempotency.js` | 5, 6, 7 |
| Même clé, autre corps → `422 idempotency-key-reused` | `middleware/idempotency.js` | 14 |
| Clé de moins de 8 / plus de 64 caractères, ou caractères spéciaux → `400` | `middleware/idempotency.js` | 15, 16, 17 |
| Annuler une commande déjà annulée ne change rien → `200` | `services/orders.js` | 20, 21, 22 |
| Bonus : même clé en même temps → `409 idempotency-key-in-progress` | `middleware/idempotency.js` | `npm run idempotence` |
| Bonus : expiration des clés après 24 h et nettoyage horaire | `middleware/idempotency.js`, `server.js` | — |
| Bonus : ETag faible sur la page de `GET /v1/events` et `304` | `etag.js`, `routes/events.js` | 23, 24 |

---

## Débat : pourquoi `422` et pas `409` quand une clé est réutilisée pour une autre commande ?

- **`409 Conflict`** dit : « ta requête est correcte, mais l'**état actuel de la ressource** l'empêche ; si l'état change, la même requête pourra passer ». C'est le cas de `sold-out` : si une place se libère, la même commande réussira.
- Une clé réutilisée avec un autre corps n'a rien à voir avec l'état d'une ressource : c'est **la requête elle-même** qui est incohérente. Elle associe à une clé déjà liée à la commande A le contenu d'une commande B. Réessayer ne servira jamais à rien : il faut une nouvelle clé. Ce cas correspond à `422 Unprocessable Content` : la syntaxe est bonne, mais le contenu ne peut pas être traité.
- Le brouillon IETF *The Idempotency-Key HTTP Header Field* recommande d'ailleurs `422` pour ce cas, et `409` pour l'autre cas : **la même clé encore en cours de traitement**. Là, réessayer plus tard fonctionnera, d'où notre `409` + `Retry-After: 1`.

En résumé : `409` = « réessaie plus tard, l'état va changer » ; `422` = « ne réessaie pas, corrige ta requête ».

---

## Choix et limites assumés

- **Où vit l'idempotence ?** Dans un middleware HTTP placé **après** la validation du corps et **avant** l'appel au service. La clé est donc recherchée avant toute création : un rejeu ne crée jamais de billets. L'empreinte (SHA-256) porte sur la méthode, le chemin et le corps validé, en JSON canonique : l'ordre des champs ne compte pas.
- **Périmètre de la clé :** l'e-mail de l'acheteur, comme demandé (clé primaire `(scope, key)`). Deux acheteurs peuvent choisir la même clé sans se gêner. À partir de S7, ce sera l'utilisateur authentifié.
- **Les échecs ne sont pas mémorisés.** Une réponse `4xx`/`5xx` libère la clé : après un `409 sold-out`, le client peut réessayer avec la même clé si une place se libère. Seuls les succès sont rejoués.
- **Réservation de la clé (bonus 409).** La clé est lue **et** réservée (statut `NULL`) dans la même transaction. La première requête la réserve. Les suivantes voient « en cours » et reçoivent `409`, jusqu'à ce que la réponse soit mémorisée. Si le client se déconnecte en cours de route, la commande est quand même créée et mémorisée : c'est elle que son prochain essai retrouvera. Une réservation jamais terminée (serveur arrêté en pleine requête) est considérée abandonnée après 30 s. Avec SQLite, les requêtes sont si rapides que le cas ne se voit pas à la main. Le script `api/scripts/idempotence.mjs` ajoute 30 ms de latence aux transactions et obtient `201, 409, 409, 409, 409`, puis un rejeu `201` et 2 places restantes sur 3.
- **Expiration :** `expires_at` = création + 24 h. Une clé expirée est oubliée à la lecture. Le serveur purge les clés expirées au démarrage, puis toutes les heures (`setInterval(...).unref()`).
- **La version change aussi quand des places sont vendues ou rendues.** `remaining` fait partie de la représentation de l'événement : sans incrémenter la version, un client en cache recevrait `304` avec un nombre de places faux. Le prix à payer : une organisatrice qui modifie un événement très demandé peut recevoir `412` si un billet s'est vendu entre sa lecture et sa modification. Elle relit et renvoie, ce qui est le comportement attendu de la concurrence optimiste.
- **Vérification de version en une seule instruction.** Le service compare d'abord la version lue (pour répondre `412` plutôt qu'un autre code sur des données périmées), mais c'est `UPDATE … WHERE id = ? AND version = ?` qui garantit le résultat : si une autre requête passe entre-temps, aucune ligne n'est modifiée et le service répond `412`. Ce sera indispensable sous PostgreSQL (S6).
- **`If-Match: *`** est accepté (RFC 9110 : « n'importe quelle version existante »). Un ETag qui ne correspond pas au format ou à l'événement donne `412`.
- **ETag de la liste :** ETag **faible** (`W/"events-…"`), empreinte du corps de la page. Il ne sert qu'au cache (`If-None-Match`), jamais à `If-Match`.
