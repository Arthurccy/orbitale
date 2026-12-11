// Journal d'usage d'une version dépréciée (bonus S5) : une ligne JSON par appel, une fois la réponse
// envoyée. Compter les clients encore sur la v1, c'est ce qui permettra de décider quand l'éteindre.
// Identifiant du client : l'en-tête X-Client-Id s'il est fourni (en attendant l'authentification
// de S7), sinon une empreinte de l'IP et du User-Agent, hachée pour ne pas journaliser de donnée personnelle.
import { createHash } from 'node:crypto';

const CLIENT_ID = /^[A-Za-z0-9._-]{1,64}$/;

export function clientOf(req) {
  const declared = req.get('X-Client-Id');
  if (declared && CLIENT_ID.test(declared)) return declared;
  const fingerprint = `${req.ip}|${req.get('User-Agent') ?? ''}`;
  return `anonyme-${createHash('sha256').update(fingerprint).digest('hex').slice(0, 12)}`;
}

export const usageLog = (version, write = (line) => console.info(line)) => (req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    write(
      JSON.stringify({
        event: 'deprecated-api-call',
        version,
        client: clientOf(req),
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        ms: Date.now() - started,
        at: new Date(started).toISOString(),
      }),
    );
  });
  next();
};
