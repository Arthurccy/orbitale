// Assemblage : middlewares, routes, gestion d'erreurs centralisée.
import express from 'express';
import { problemHandler, notFound, Problem } from './errors.js';
import { requireJson } from './middleware/validate.js';
import { idempotency } from './middleware/idempotency.js';
import { eventsService } from './services/events.js';
import { ordersService } from './services/orders.js';
import { eventsRouter } from './routes/events.js';
import { ordersRouter } from './routes/orders.js';
import { docsRouter } from './docs.js';
import { deprecated } from './middleware/deprecation.js';
import { usageLog } from './middleware/usage-log.js';

// PostgreSQL rejette les octets nuls (\0) en UTF-8 (erreur 22021 → 500) : on les filtre en amont.
const hasNullByte = (v) =>
  typeof v === 'string'
    ? v.includes('\0')
    : Array.isArray(v)
      ? v.some(hasNullByte)
      : v && typeof v === 'object'
        ? Object.values(v).some(hasNullByte)
        : false;

// req.path est encore encodé (« %00 ») : c'est la forme décodée qui arrive dans req.params, puis en SQL.
// Un encodage invalide (« %E0 ») est laissé au routeur, qui le traite lui-même.
const decodedPath = (path) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

function rejectNullBytes(req, res, next) {
  if (hasNullByte(decodedPath(req.path))) throw notFound(`Route ${req.method} ${req.path}`);
  if (hasNullByte(req.query) || hasNullByte(req.body)) {
    throw new Problem(422, 'validation', 'Requête invalide', 'Les caractères nuls (NUL) ne sont pas autorisés', {
      errors: [{ field: '(requête)', message: 'Les caractères nuls (NUL) ne sont pas autorisés' }],
    });
  }
  next();
}

// logDeprecatedCalls : journal des appels à la v1 (bonus S5), coupé par les tests pour garder leur sortie lisible.
export function createApp(db, { logDeprecatedCalls = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false); // nos ETag sont calculés à partir de la version (src/etag.js)

  app.use(requireJson); // 415 si le corps n'est pas annoncé en JSON
  app.use(express.json({ limit: '100kb' })); // 400 si le JSON est mal formé (voir errors.js)
  app.use(rejectNullBytes);

  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  app.use(docsRouter()); // Swagger UI sur /docs, contrat sur /openapi.yaml
  // v1 et v2 : mêmes services (même logique, même base), deux représentations (S5).
  const events = eventsService(db);
  // La v1 des événements est dépréciée depuis le 11/12/2026 et sera retirée le 30/06/2027.
  const v1Deprecation = deprecated({
    since: new Date('2026-12-11T00:00:00Z'),
    sunset: new Date('2027-06-30T00:00:00Z'),
    successor: '/v2/events',
  });
  const v1Log = logDeprecatedCalls ? [usageLog('v1')] : [];
  app.use('/v1/events', v1Deprecation, ...v1Log, eventsRouter(events, 1));
  app.use('/v2/events', eventsRouter(events, 2));
  // Périmètre d'une clé d'idempotence : l'acheteur (l'utilisateur connecté à partir de S7).
  const idempotent = idempotency(db, { scopeOf: (req) => req.body.buyerEmail });
  app.use('/v1', ordersRouter(ordersService(db), { idempotent }));

  // Toute route inconnue → 404 au format Problem Details
  app.use((req, res) => {
    throw notFound(`Route ${req.method} ${req.path}`);
  });
  app.use(problemHandler); // toujours en dernier
  return app;
}
