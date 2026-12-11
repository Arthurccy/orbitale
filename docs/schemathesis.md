# Tests de contrat avec Schemathesis (S6)

Commande exécutée (identique dans `.github/workflows/ci.yml`) :

```bash
st run openapi.yaml --url http://localhost:3000 \
  --max-examples 50 \
  --exclude-path /v1/scans \
  --exclude-checks positive_data_acceptance,missing_required_header
```

Les quatre phases tournent (examples, coverage, fuzzing, stateful). Résultat sur PostgreSQL, après la revue :
1668, 1758 et 1761 cas générés avec les graines 11, 22 et 33, tous passés, aucune réponse 500 dans le journal de l'API.

## Anomalies détectées et corrections apportées

| Constat | Analyse | Décision |
| --- | --- | --- |
| Méthode HTTP non prévue (`TRACE /v1/events`, `PUT /v1/events/{id}`, etc.) renvoyait `404` | Express renvoie 404 par défaut lorsqu'aucune route ne correspond à la méthode sur un chemin existant. | **Corrigé dans l'API** : ajout de `methodNotAllowed(allow)` (`405 Method Not Allowed` + en-tête `Allow`) sur les routes `/v1/events`, `/v2/events`, `/v1/orders`, `/v1/orders/{id}`, `/v1/orders/{id}/tickets` et `/v1/tickets/{id}`. |
| `GET /v2/events` et `GET /v2/events/{eventId}` avec `?fields=...` | Le schéma `EventV2` exigeait tous les champs alors que la projection `fields` ne renvoie que `id` + les champs demandés. | **Corrigé dans `openapi.yaml`** : ajout de `EventV2Projected` (`required: [id]`) pour les lectures `GET` v2. |
| Octets nuls (`\0`) en fuzzing sur PostgreSQL | PostgreSQL rejette les octets nuls en UTF-8 (erreur `22021` → `500`). | **Corrigé dans l'API** : middleware `rejectNullBytes` dans `app.js` (`404` dans le chemin, `422` dans la query ou le corps). |
| `422` `idempotency-key-reused` sans propriété `errors` | Le contrat `ValidationProblem` (422) impose un tableau `errors`, absent de la réponse `keyReused()`. | **Corrigé dans l'API** : ajout de `errors: [{ field: 'Idempotency-Key', ... }]` dans `middleware/idempotency.js`. |
| Octet nul dans un identifiant de chemin (`GET /v1/events/%00`, et 6 autres routes) → `500` sur PostgreSQL | Trouvé en revue, pas par Schemathesis (la phase coverage était désactivée). Le filtre `rejectNullBytes` testait `req.path`, encore encodé (`%00`) ; la forme décodée arrivait dans `req.params` puis en SQL. | **Corrigé dans l'API** : le filtre teste le chemin décodé (`404`). Test de régression dans `api/test/api.test.js`, rejoué sur PostgreSQL en CI (`TEST_DATABASE_URL`). |
| Requête Newman 9 (dépréciation v1) rouge dès que la base contient deux événements | L'API envoyait deux en-têtes `Link` séparés (`successor-version`, puis `next`) ; Postman ne lit que le dernier. La CI passait parce que sa base était vide (pas de page suivante). | **Corrigé dans l'API** : un seul en-tête `Link`, liens séparés par des virgules, comme le décrit le contrat (`api/src/link.js`). Test de régression ajouté. |
| `405` absent du contrat | L'API renvoie `405` + `Allow`, mais aucune opération ne le documentait. | **Corrigé dans `openapi.yaml`** : réponse `MethodNotAllowed` (en-tête `Allow`) sur les 15 opérations implémentées. |
| `DELETE /v1/events/{id}` avec commandes annulées | Si des commandes existent en base (même annulées), la contrainte de clé étrangère empêche la suppression. | **Déjà géré dans le service** (`services/events.js`) : refus en `409 Conflict` (`event-has-orders`) dès qu'une commande référence l'événement. |

## Faux positifs et vérifications exclues

1. **`missing_required_header` (`If-Match` sur `PATCH`)** :
   - Schemathesis s'attend à un code `400` ou `422` lorsqu'un en-tête requis est absent.
   - Conformément à la RFC 6585 (et à la S4), l'API renvoie **`428 Precondition Required`** quand `If-Match` est absent. Ce n'est pas un bug, d'où l'exclusion de `missing_required_header`.

2. **`positive_data_acceptance` (curseur synthétique)** :
   - Schemathesis génère des chaînes respectant le format `cursor` du schéma OpenAPI (ex. chaîne alphanumérique aléatoire) et s'attend à un succès (`2xx`).
   - Un curseur est un jeton opaque produit par le serveur : un curseur inventé par le client est légitimement rejeté en **`422 Unprocessable Content`**. C'est pourquoi `positive_data_acceptance` est exclu.

3. **`--exclude-path /v1/scans`** :
   - Les routes `/v1/scans` figurent déjà dans le contrat Design-First (`openapi.yaml`), mais leur implémentation n'est prévue que dans une séance ultérieure (elles renvoient donc `404` à ce stade).

## Exclusions retirées après la revue

La première version de la CI excluait aussi `unsupported_method` et `ensure_resource_availability`, et désactivait la phase coverage (`--phases examples,fuzzing,stateful`). La raison donnée était que la méthode `QUERY` serait rejetée par le parseur HTTP de Node.js avant Express. Ce n'est pas reproduit : `QUERY /v1/events` et `QUERY /v2/events` (avec ou sans corps) reçoivent bien `405` et `Allow`. Avec les quatre phases et ces deux vérifications réactivées, Schemathesis passe sur trois graines différentes. Les exclusions sont donc retirées : une vérification n'est désactivée que si un échec réel est justifié.

## Avertissements restants (non bloquants)

- **`PATCH /v1/events/{eventId}` et `PATCH /v2/events/{eventId}` : « Missing test data » et « Schema validation mismatch ».** Ces opérations exigent un `If-Match` égal à l'ETag courant. Schemathesis génère des valeurs d'`If-Match` au hasard : il obtient surtout `412` (ETag périmé), `428` ou `404` (identifiant inventé), et atteint rarement la logique de modification. C'est le comportement voulu (concurrence optimiste, S4). La logique de `PATCH` est couverte par les tests d'intégration (`If-Match périmé refusé en 412`) et par `verif_s04`.
- **`GET /v2/events/{eventId}` et `POST /v1/orders` : « Schema validation mismatch ».** `fields` n'accepte qu'une liste de noms connus, et une commande n'aboutit que pour un événement publié qui a encore des places : le schéma ne peut pas exprimer ces règles, donc la plupart des données générées sont refusées en `422` ou `409`. Les cas réussis sont couverts par Newman et les tests d'intégration.
