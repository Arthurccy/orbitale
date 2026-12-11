// Idempotence des créations (S4) : une même requête rejouée avec la même Idempotency-Key
// renvoie la réponse d'origine au lieu de créer un doublon (coupure réseau, double clic, retry).
import { createHash } from 'node:crypto';
import { Problem } from '../errors.js';

// 8 à 64 caractères : lettres, chiffres, « - » et « _ » (un UUID convient).
const KEY_FORMAT = /^[A-Za-z0-9_-]{8,64}$/;
const TTL_MS = 24 * 60 * 60 * 1000;
// Réservation jamais terminée (serveur arrêté en pleine requête) : considérée abandonnée après 30 s.
const STALE_MS = 30 * 1000;

const invalidKey = () =>
  new Problem(400, 'invalid-idempotency-key', 'Idempotency-Key invalide', 'La clé doit faire 8 à 64 caractères parmi A-Z, a-z, 0-9, « - » et « _ »');

const keyReused = () =>
  new Problem(
    422,
    'idempotency-key-reused',
    'Idempotency-Key déjà utilisée',
    'Cette clé a déjà servi pour une autre requête : génère une nouvelle clé pour une nouvelle commande',
    { errors: [{ field: 'Idempotency-Key', message: 'Cette clé a déjà servi pour une autre requête' }] },
  );

// JSON canonique (clés triées) : deux corps identiques à l'ordre des champs près ont la même empreinte.
const canonical = (v) =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
      : JSON.stringify(v);

const fingerprint = (req) =>
  createHash('sha256').update(`${req.method} ${req.baseUrl}${req.path}\n${canonical(req.body)}`).digest('hex');

const keyInProgress = () =>
  new Problem(409, 'idempotency-key-in-progress', 'Requête déjà en cours', 'Une requête avec cette clé est en cours de traitement : réessaie dans un instant');

// À placer APRÈS la validation du corps : l'empreinte porte sur le corps normalisé,
// et la recherche de la clé a lieu AVANT l'appel au service (sinon le rejeu recréerait des billets).
export function idempotency(db, { scopeOf }) {
  return async (req, res, next) => {
    const key = req.get('Idempotency-Key');
    if (key === undefined) return next();
    if (!KEY_FORMAT.test(key)) throw invalidKey();

    const scope = scopeOf(req);
    const hash = fingerprint(req);
    const now = new Date();

    // Lecture et réservation de la clé dans une même transaction : deux requêtes simultanées
    // avec la même clé ne peuvent pas la réserver toutes les deux.
    const stored = await db.tx(async (tx) => {
      let row = await tx.get('SELECT * FROM idempotency_keys WHERE scope = ? AND key = ?', [scope, key]);
      const expired = row && row.expires_at <= now.toISOString();
      const abandoned = row && row.status === null && row.created_at <= new Date(now.getTime() - STALE_MS).toISOString();
      if (expired || abandoned) {
        await tx.run('DELETE FROM idempotency_keys WHERE scope = ? AND key = ?', [scope, key]); // clé oubliée
        row = undefined;
      }
      if (!row) {
        // Réservation : statut NULL tant que la première requête n'a pas répondu.
        await tx.run(
          'INSERT INTO idempotency_keys (key, scope, request_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
          [key, scope, hash, now.toISOString(), new Date(now.getTime() + TTL_MS).toISOString()],
        );
      }
      return row;
    });

    if (stored) {
      if (stored.request_hash !== hash) throw keyReused();
      if (stored.status === null) throw keyInProgress().withHeader('Retry-After', '1');
      // Rejeu : même statut, mêmes en-têtes (Location), même corps.
      res.status(stored.status).set(JSON.parse(stored.headers)).set('Idempotent-Replayed', 'true');
      return res.type('application/json').send(stored.body);
    }

    // Clé réservée : on laisse la route répondre, puis on mémorise la réponse si elle a réussi.
    // Un échec n'est pas mémorisé : la réservation est libérée et le client peut réessayer.
    // Si le client se déconnecte en cours de route, la commande est quand même créée et mémorisée :
    // c'est justement elle que son prochain essai doit retrouver.
    const release = () => db.tx((tx) => tx.run('DELETE FROM idempotency_keys WHERE scope = ? AND key = ?', [scope, key]));

    const send = res.json.bind(res);
    res.json = (body) => {
      const headers = res.get('Location') ? { Location: res.get('Location') } : {};
      const save =
        res.statusCode >= 400
          ? release()
          : db.tx((tx) =>
              tx.run('UPDATE idempotency_keys SET status = ?, headers = ?, body = ? WHERE scope = ? AND key = ?', [
                res.statusCode,
                JSON.stringify(headers),
                JSON.stringify(body),
                scope,
                key,
              ]),
            );
      save.then(() => send(body), next);
      return res;
    };
    next();
  };
}

// Nettoyage des clés expirées (24 h, comme Stripe) : appelé au démarrage puis toutes les heures.
export const purgeExpiredKeys = (db) =>
  db.tx((tx) => tx.run('DELETE FROM idempotency_keys WHERE expires_at <= ?', [new Date().toISOString()]));
