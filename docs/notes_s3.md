# TP Séance 3 — Du mock à la vraie API
## Notes et choix de conception (Livrable S3)

**Projet :** Orbitale  
**Binôme :** Arthur COURCHAY — Victor HABERT  
**Module :** M2 Web Services — CRUD en couches et validation  
**Date :** 10 décembre 2026  

---

## Résultat

`node verif/verif_s03.mjs` : **17 réussi(s), 0 échec(s)**.

---

## Étape 4 — Supprimer un événement qui a des ventes : `409 Conflict`

**Comportement retenu :**

| Situation | Réponse |
| :--- | :--- |
| L'événement n'existe pas | `404 Not Found` |
| Aucun billet vendu, aucune commande | `204 No Content`, sans corps |
| Des commandes existent, même annulées | `409 Conflict`, problème `event-has-orders` |

**Pourquoi `409` :**

- La requête est correcte et la ressource existe : ce n'est ni un `400`/`422` (rien n'est mal formé ni invalide dans la requête) ni un `404`. C'est **l'état courant de la ressource** qui interdit l'opération, ce qui est exactement la définition de `409 Conflict` (RFC 9110, § 15.5.10). Ici le conflit est définitif : une commande n'est jamais supprimée, même annulée, car elle sert d'historique. Rejouer le `DELETE` donnera toujours `409` ; la seule issue est d'annuler l'événement.
- Le problème renvoyé indique la marche à suivre : annuler l'événement avec `PATCH /v1/events/{id}` et `{"status": "cancelled"}`. Dans une transaction, cette annulation annule aussi ses commandes et ses billets encore valides, et remet les places à zéro. Les commandes, les billets et leur historique restent consultables par les acheteurs et par la comptabilité. Un événement annulé ne peut plus être republié.
- C'est cohérent avec le contrat S2 (réponse `409` déjà déclarée sur `DELETE`) et avec `ressources.md`.

**Alternatives écartées :**

- **Annulation automatique des commandes en cascade :** un `DELETE` qui rembourse et invalide silencieusement des centaines de billets est un effet de bord bien trop lourd pour une méthode qu'un client peut appeler par erreur. L'annulation est une décision métier qui mérite une action explicite : c'est `PATCH status = cancelled` qui porte cette cascade, et la ressource reste visible.
- **Suppression logique** (`deleted_at`, `200` ou `204` mais la ligne reste) : elle masque l'événement tout en gardant ses ventes, mais le client croit avoir supprimé une ressource qui continue d'exister pour les billets. Le statut `cancelled` exprime déjà cette situation, de façon visible et sans ambiguïté.
- **`403 Forbidden` :** il signale un problème de droits, pas d'état. Un administrateur aurait les droits, et l'opération resterait pourtant impossible.

**Mise en œuvre :** la règle est dans le service, pas dans la route. Elle est vérifiée par la base dans l'instruction elle-même, avant que la contrainte de clé étrangère ne puisse lever une erreur (qui donnerait un `500`) :

```sql
DELETE FROM events
 WHERE id = ? AND sold = 0
   AND NOT EXISTS (SELECT 1 FROM orders WHERE event_id = ?)
-- 0 ligne supprimée alors que l'événement existe => 409
```

La même idée protège le `PATCH` : une capacité inférieure au nombre de billets vendus est refusée en `409` (`capacity-below-sold`), et la condition `sold <= capacity` est revérifiée dans l'`UPDATE`.

---

## Autres choix de la séance

- **Trois couches :** les routes ne font que valider, appeler le service et choisir le statut. Les services lèvent des erreurs métier nommées (`soldOut`, `eventNotOnSale`, `capacityBelowSold`, `eventHasOrders`…, définies dans `src/domain/errors.js`), qui ne portent qu'un code métier et aucun statut HTTP. La table de correspondance code métier → statut HTTP est à un seul endroit, le gestionnaire central `src/errors.js`, qui produit le `application/problem+json`.
- **400, 415 ou 422 :** JSON illisible → `400` ; corps non annoncé en `application/json` → `415` (ajouté au contrat) ; corps lisible mais contraire au contrat (champ manquant, type faux, borne dépassée, champ inconnu) → `422` avec la liste `errors`, où chaque champ fautif est nommé.
- **Liste blanche du `PATCH` :** une table `COLONNES` (champ du contrat → colonne) est la seule source des noms de colonnes de l'`UPDATE`. `{"sold": 0}` est refusé en `422` par le schéma strict, et ne pourrait de toute façon jamais atteindre le SQL.
- **Alignement du contrat :** la réponse d'une commande expose `quantity` et `total` (au lieu de `totalAmount`), comme l'attend le script. Les schémas Zod suivent le contrat : `price` est un entier strictement positif, `description` accepte `null`. La table `tickets` stocke désormais `price_cents` et `created_at` pour exposer le schéma `Ticket`.
- **Cycle de vie d'un événement :** `draft` ↔ `published` → `cancelled`, et `cancelled` est définitif. Repasser en `draft` est refusé dès qu'un billet est vendu. Une transition interdite renvoie `409` (`invalid-status-transition`).
- **Dates :** un événement ne peut pas être créé ni déplacé dans le passé (`422`, champ `startsAt`), et on ne vend pas de billets pour un événement qui a déjà commencé (`422`, champ `eventId`).
- **Erreurs du transport :** un charset ou un `Content-Encoding` non supporté renvoie `415`, un corps qui ne correspond pas à son encodage ou une URL mal encodée renvoie `400`, toujours en problem+json, au lieu d'un `500`.
- **Bonus annulation :** `PATCH /v1/orders/{id}` avec `{"status": "cancelled"}`. Dans une transaction, la commande et ses billets passent à `cancelled` et les places sont rendues. Réponse `409` si la commande est déjà annulée, si l'événement a commencé ou si un billet a été utilisé.

---

## Bonus — Dix commandes simultanées pour trois places

Script : [`api/scripts/concurrence.mjs`](../api/scripts/concurrence.mjs) (`npm run concurrence`, API démarrée).  
Il crée un événement de 3 places, puis envoie 10 commandes d'une place en parallèle (`Promise.all`).

**Résultat obtenu :**

```text
Statuts reçus      : 201, 201, 201, 409, 409, 409, 409, 409, 409, 409
201 Created        : 3 (attendu : 3)
409 Conflict       : 7 (attendu : 7)
Places restantes   : 0 (attendu : 0)
```

**Pourquoi il n'y a pas de survente :** la réservation tient en une seule instruction SQL, qui vérifie et écrit en même temps :

```sql
UPDATE events SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity
```

Si la condition n'est plus vraie, la base ne modifie aucune ligne (`changes = 0`) et le service lève l'erreur `sold-out`, traduite en `409 Conflict`. Avec la version « je lis le nombre de places, je compare, puis j'écris », deux requêtes peuvent lire « 1 place libre » au même instant et passer toutes les deux.

**Limite honnête de l'expérience :** avec SQLite, l'adaptateur fourni sérialise déjà les transactions (`BEGIN IMMEDIATE` et une file d'attente), donc même la version naïve donnerait ici 3 × `201`. L'instruction unique devient indispensable avec PostgreSQL (S6), où plusieurs transactions s'exécutent réellement en parallèle : c'est elle qui garantit l'absence de survente, quel que soit le moteur.
