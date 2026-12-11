// ETag et requêtes conditionnelles (RFC 9110, section 13) : préoccupation purement HTTP.

// ETag fort d'un événement, construit à partir de son identifiant et de sa version.
// Les guillemets font partie de la valeur : "ev-6f1c2b8e-...-v3".
export const etagOf = (ev) => `"ev-${ev.id}-v${ev.version}"`;

// Liste d'ETag d'un en-tête If-None-Match / If-Match (« "a", W/"b" » ou « * »).
const parseList = (header) => header.split(',').map((s) => s.trim()).filter(Boolean);

// If-None-Match : comparaison faible (le préfixe W/ est ignoré).
export function noneMatchHits(header, etag) {
  if (!header) return false;
  const tags = parseList(header);
  return tags.includes('*') || tags.some((t) => t.replace(/^W\//, '') === etag);
}
