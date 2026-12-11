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

// If-Match (comparaison forte) : version de l'événement que le client a lue.
//   null -> « * » (n'importe quelle version existante)
//   0    -> aucun ETag reconnu pour cet événement : il ne peut pas correspondre (412)
export function expectedVersion(header, id) {
  const tags = parseList(header);
  if (tags.includes('*')) return null;
  for (const t of tags) {
    const m = /^"ev-(.+)-v(\d+)"$/.exec(t);
    if (m && m[1] === id) return Number(m[2]);
  }
  return 0;
}
