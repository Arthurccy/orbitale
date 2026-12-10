// Validation déclarative des entrées (S3) : le schéma Zod reflète le schéma OpenAPI.
// .strict() refuse les champs inconnus : c'est aussi la protection contre le mass assignment (S12).

import { Problem } from '../errors.js';

// Un champ inconnu est signalé par son nom (i.keys) plutôt que par « (corps) ».
const fieldOf = (i) => [...i.path, ...(i.code === 'unrecognized_keys' ? [i.keys.join(', ')] : [])].join('.') || '(corps)';
const toErrors = (issues) => issues.map((i) => ({ field: fieldOf(i), message: i.message }));

export const validateBody = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    throw new Problem(422, 'validation', 'Requête invalide', 'Le corps de la requête ne respecte pas le contrat', {
      errors: toErrors(result.error.issues),
    });
  }
  req.body = result.data;
  next();
};

export const validateQuery = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.query);
  if (!result.success) {
    throw new Problem(422, 'validation', 'Paramètres invalides', 'Les paramètres de requête ne respectent pas le contrat', {
      errors: toErrors(result.error.issues),
    });
  }
  req.validQuery = result.data;
  next();
};

// Un POST/PATCH avec un corps doit annoncer du JSON, sinon 415.
export function requireJson(req, res, next) {
  const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'];
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && hasBody && !req.is('application/json')) {
    throw new Problem(415, 'unsupported-media-type', 'Type de contenu non supporté', 'Envoie le corps en application/json');
  }
  next();
}
