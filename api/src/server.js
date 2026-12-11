import { config } from './config.js';
import { openDb } from './db/index.js';
import { createApp } from './app.js';
import { purgeExpiredKeys } from './middleware/idempotency.js';

const db = await openDb(config.databaseUrl);

// Les clés d'idempotence expirent après 24 h : purge au démarrage, puis toutes les heures.
const purge = () => purgeExpiredKeys(db).catch((err) => console.error('[purge idempotency_keys]', err));
await purge();
setInterval(purge, 60 * 60 * 1000).unref();
createApp(db).listen(config.port, () => {
  console.log(`Orbitale API sur http://localhost:${config.port} (base : ${db.kind})`);
});
