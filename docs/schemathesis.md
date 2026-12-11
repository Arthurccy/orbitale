# Tests de contrat avec Schemathesis (S6)

Commande exécutée :

```bash
st run openapi.yaml --url http://localhost:3000 \
  --max-examples 50 \
  --phases examples,fuzzing,stateful \
  --exclude-path /v1/scans \
  --exclude-checks positive_data_acceptance,missing_required_header,unsupported_method,ensure_resource_availability
```

## Anomalies détectées et corrections apportées

| Constat | Analyse | Décision |
| --- | --- | --- |
| Méthode HTTP non prévue (`TRACE /v1/events`, `PUT /v1/events/{id}`, etc.) renvoyait `404` | Express renvoie 404 par défaut lorsqu'aucune route ne correspond à la méthode sur un chemin existant. | **Corrigé dans l'API** : ajout de `methodNotAllowed(allow)` (`405 Method Not Allowed` + en-tête `Allow`) sur les routes `/v1/events`, `/v2/events`, `/v1/orders`, `/v1/orders/{id}`, `/v1/orders/{id}/tickets` et `/v1/tickets/{id}`. |
| `GET /v2/events` et `GET /v2/events/{eventId}` avec `?fields=...` | Le schéma `EventV2` exigeait tous les champs alors que la projection `fields` ne renvoie que `id` + les champs demandés. | **Corrigé dans `openapi.yaml`** : ajout de `EventV2Projected` (`required: [id]`) pour les lectures `GET` v2. |
| Octets nuls (`\0`) en fuzzing sur PostgreSQL | PostgreSQL rejette les octets nuls en UTF-8 (erreur `22021` → `500`). | **Corrigé dans l'API** : middleware `rejectNullBytes` dans `app.js` (`404` dans le chemin, `422` dans la query ou le corps). |
| `422` `idempotency-key-reused` sans propriété `errors` | Le contrat `ValidationProblem` (422) impose un tableau `errors`, absent de la réponse `keyReused()`. | **Corrigé dans l'API** : ajout de `errors: [{ field: 'Idempotency-Key', ... }]` dans `middleware/idempotency.js`. |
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

4. **`unsupported_method` et `--phases examples,fuzzing,stateful` (méthode expérimentale `QUERY`)** :
   - Les méthodes HTTP standards non prévues (`TRACE`, `PUT`, etc.) renvoient bien `405 Method Not Allowed` avec l'en-tête `Allow`.
   - En revanche, Schemathesis v4 (notamment dans sa phase `coverage`) envoie la méthode expérimentale `QUERY` (avec ou sans corps), que le parseur HTTP natif de Node.js (`llhttp`) rejette en `400` ou par fermeture de connexion avant même d'atteindre Express. C'est pourquoi `unsupported_method` est exclu et la phase `coverage` désactivée.

5. **`ensure_resource_availability` (`ST302`)** :
   - En phase *stateful*, Schemathesis crée un événement via `POST /v1/events`, le supprime via `DELETE /v2/events/{id}`, puis tente de le manipuler via `/v1/events/{id}` et reçoit `404`.
   - Comme `/v1/events/{id}` et `/v2/events/{id}` exposent la même ressource en base (coexistence v1/v2), ce `404` après suppression par la v2 est attendu.
