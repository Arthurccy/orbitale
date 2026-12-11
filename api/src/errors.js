// Erreurs au format RFC 9457 « Problem Details for HTTP APIs » (S1, S3).
import { DomainError } from './domain/errors.js';
import { etagOf } from './etag.js';

export const PROBLEM_BASE = 'https://api.orbitale.test/problems/';

export class Problem extends Error {
  constructor(status, slug, title, detail, extra = {}) {
    super(detail ?? title);
    this.status = status;
    this.type = PROBLEM_BASE + slug;
    this.title = title;
    this.detail = detail;
    this.extra = extra;
    this.headers = {};
  }

  withHeader(name, value) {
    this.headers[name] = value;
    return this;
  }
}

// Erreur HTTP « ressource introuvable » (utilisée par la couche HTTP pour une route inconnue).
export const notFound = (what) => new Problem(404, 'not-found', 'Ressource introuvable', `${what} introuvable`);

// Méthode HTTP non prévue sur une route existante (RFC 9110 : en-tête Allow obligatoire).
export const methodNotAllowed = (allow) =>
  new Problem(405, 'method-not-allowed', 'Méthode non autorisée', `Méthodes autorisées : ${allow}`).withHeader('Allow', allow);

// Négociation de contenu : aucun des formats acceptés par le client (Accept) n'est disponible.
export const notAcceptable = () =>
  new Problem(406, 'not-acceptable', 'Format non disponible', 'Formats disponibles : application/json, application/xml');

// Requête conditionnelle obligatoire : PATCH d'un événement sans If-Match.
export const preconditionRequired = () =>
  new Problem(428, 'precondition-required', 'If-Match requis', 'Lis l\'événement (GET), puis renvoie son ETag dans l\'en-tête If-Match');

// Correspondance erreur métier -> statut HTTP : le SEUL endroit où le métier rencontre HTTP.
const DOMAIN_TO_HTTP = {
  'not-found': [404, 'Ressource introuvable'],
  'unknown-event': [422, 'Événement inconnu'],
  'event-not-on-sale': [422, 'Événement non ouvert à la vente'],
  'sold-out': [409, 'Places insuffisantes'],
  'capacity-below-sold': [409, 'Capacité insuffisante'],
  'event-has-orders': [409, 'Événement avec des commandes'],
  'invalid-status-transition': [409, 'Changement de statut interdit'],
  'starts-in-past': [422, 'Date de début passée'],
  'version-mismatch': [412, 'Version périmée'],
  'order-not-cancellable': [409, 'Commande non annulable'],
};

function fromDomain(err) {
  const mapping = DOMAIN_TO_HTTP[err.code];
  if (!mapping) return undefined;
  const [status, title] = mapping;
  // Une donnée du corps qui contredit une règle métier est signalée champ par champ, comme une 422 de validation.
  const extra = status === 422 && err.field ? { errors: [{ field: err.field, message: err.message }] } : {};
  const problem = new Problem(status, err.code, title, err.message, extra);
  // 412 : on renvoie l'ETag courant, pour que le client sache quelle version relire.
  if (err.code === 'version-mismatch') {
    problem.extra.currentEtag = etagOf(err.current);
    problem.withHeader('ETag', etagOf(err.current));
  }
  return problem;
}

// Erreurs levées par Express/body-parser avant nos routes (corps illisible, encodage, URI mal formée).
function fromHttpLayer(err) {
  if (err.type === 'entity.parse.failed') {
    return new Problem(400, 'malformed-json', 'JSON mal formé', 'Le corps de la requête n\'est pas un JSON valide');
  }
  if (err.type === 'entity.too.large') {
    return new Problem(413, 'payload-too-large', 'Corps trop volumineux', 'Le corps de la requête dépasse 100 ko');
  }
  if (err.type === 'charset.unsupported') {
    return new Problem(415, 'unsupported-media-type', 'Type de contenu non supporté', 'Envoie le corps en JSON encodé en UTF-8');
  }
  if (err.type === 'encoding.unsupported') {
    return new Problem(415, 'unsupported-media-type', 'Encodage non supporté', 'Content-Encoding accepté : identity, gzip ou deflate');
  }
  if (typeof err.code === 'string' && err.code.startsWith('Z_')) {
    return new Problem(400, 'malformed-body', 'Corps illisible', 'Le corps ne correspond pas au Content-Encoding annoncé');
  }
  // Toute autre erreur client signalée par Express (ex. URI mal encodée) : on garde son statut 4xx.
  const status = err.status ?? err.statusCode;
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return new Problem(status, 'bad-request', 'Requête invalide', 'La requête ne peut pas être interprétée');
  }
  return undefined;
}

export function sendProblem(res, req, problem) {
  for (const [k, v] of Object.entries(problem.headers ?? {})) res.set(k, v);
  res
    .status(problem.status)
    .type('application/problem+json')
    .json({
      type: problem.type,
      title: problem.title,
      status: problem.status,
      ...(problem.detail ? { detail: problem.detail } : {}),
      instance: req.originalUrl,
      ...problem.extra,
    });
}

// Middleware Express de gestion centralisée des erreurs : aucune route ne formate ses erreurs elle-même.
// eslint-disable-next-line no-unused-vars
export function problemHandler(err, req, res, next) {
  if (err instanceof Problem) return sendProblem(res, req, err);

  const problem = (err instanceof DomainError ? fromDomain(err) : undefined) ?? fromHttpLayer(err);
  if (problem) return sendProblem(res, req, problem);

  // Erreur inattendue : on journalise côté serveur, on ne divulgue rien au client (S12).
  console.error(`[${req.method} ${req.originalUrl}]`, err);
  return sendProblem(res, req, new Problem(500, 'internal', 'Erreur interne', 'Une erreur inattendue est survenue'));
}
