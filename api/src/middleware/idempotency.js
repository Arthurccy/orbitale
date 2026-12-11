// Idempotence des créations (S4) : une même requête rejouée avec la même Idempotency-Key
// renvoie la réponse d'origine au lieu de créer un doublon (coupure réseau, double clic, retry).
import { createHash } from 'node:crypto';
import { Problem } from '../errors.js';

// 8 à 64 caractères : lettres, chiffres, « - » et « _ » (un UUID convient).
const KEY_FORMAT = /^[A-Za-z0-9_-]{8,64}$/;
const TTL_MS = 24 * 60 * 60 * 1000;

const invalidKey = () =>
  new Problem(400, 'invalid-idempotency-key', 'Idempotency-Key invalide', 'La clé doit faire 8 à 64 caractères parmi A-Z, a-z, 0-9, « - » et « _ »');

const keyReused = () =>
  new Problem(422, 'idempotency-key-reused', 'Idempotency-Key déjà utilisée', 'Cette clé a déjà servi pour une autre requête : génère une nouvelle clé pour une nouvelle commande');

// JSON canonique (clés triées) : deux corps identiques à l'ordre des champs près ont la même empreinte.
const canonical = (v) =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
      : JSON.stringify(v);

const fingerprint = (req) =>
  createHash('sha256').update(`${req.method} ${req.baseUrl}${req.path}\n${canonical(req.body)}`).digest('hex');

// À placer APRÈS la validation du corps : l'empreinte porte sur le corps normalisé,
// et la recherche de la clé a lieu AVANT l'appel au service (sinon le rejeu recréerait des billets).
export function idempotency(db, { scopeOf }) {
  return async (req, res, next) => {
    const key = req.get('Idempotency-Key');
    if (key === undefined) return next();
    if (!KEY_FORMAT.test(key)) throw invalidKey();

    const scope = scopeOf(req);
    const hash = fingerprint(req);
    const stored = await db.get('SELECT * FROM idempotency_keys WHERE scope = ? AND key = ?', [scope, key]);

    if (stored) {
      if (stored.request_hash !== hash) throw keyReused();
      // Rejeu : même statut, mêmes en-têtes (Location), même corps.
      res.status(stored.status).set(JSON.parse(stored.headers)).set('Idempotent-Replayed', 'true');
      return res.type('application/json').send(stored.body);
    }

    // Première fois : on laisse la route répondre, et on mémorise la réponse si elle a réussi.
    const send = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 400) return send(body); // un échec n'est pas mémorisé : le client peut réessayer
      const headers = res.get('Location') ? { Location: res.get('Location') } : {};
      const ts = new Date();
      db.tx((tx) =>
        tx.run(
          `INSERT INTO idempotency_keys (key, scope, request_hash, status, headers, body, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [key, scope, hash, res.statusCode, JSON.stringify(headers), JSON.stringify(body), ts.toISOString(), new Date(ts.getTime() + TTL_MS).toISOString()],
        ),
      ).then(() => send(body), next);
      return res;
    };
    next();
  };
}
