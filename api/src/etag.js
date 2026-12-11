// ETag et requêtes conditionnelles (RFC 9110, section 13) : préoccupation purement HTTP.
import { createHash } from 'node:crypto';

// ETag fort d'un événement, construit à partir de son identifiant et de sa version.
// Les guillemets font partie de la valeur : "ev-6f1c2b8e-...-v3".
// Une représentation XML a son propre ETag : un 304 ne doit jamais valider un cache d'un autre format.
export const etagOf = (ev, format = 'json') => `"ev-${ev.id}-v${ev.version}${format === 'json' ? '' : `-${format}`}"`;

// ETag faible d'une page de liste : empreinte du corps renvoyé. Il change dès qu'un événement
// de la page change (version), apparaît ou disparaît. Faible (W/) : il ne sert qu'au cache, jamais à If-Match.
export const etagOfPage = (body) => `W/"events-${createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 20)}"`;

// Liste d'ETag d'un en-tête If-None-Match / If-Match (« "a", W/"b" » ou « * »).
const parseList = (header) => header.split(',').map((s) => s.trim()).filter(Boolean);

// If-None-Match : comparaison faible (le préfixe W/ est ignoré).
export function noneMatchHits(header, etag) {
  if (!header) return false;
  const tags = parseList(header);
  const opaque = (t) => t.replace(/^W\//, '');
  return tags.includes('*') || tags.some((t) => opaque(t) === opaque(etag));
}

// If-Match (comparaison forte) : version de l'événement que le client a lue.
//   null -> « * » (n'importe quelle version existante)
//   0    -> aucun ETag reconnu pour cet événement : il ne peut pas correspondre (412)
export function expectedVersion(header, id) {
  const tags = parseList(header);
  if (tags.includes('*')) return null;
  for (const t of tags) {
    const m = /^"ev-(.+)-v(\d+)(?:-xml)?"$/.exec(t);
    if (m && m[1] === id) return Number(m[2]);
  }
  return 0;
}
