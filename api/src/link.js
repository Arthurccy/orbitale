// En-tête Link (RFC 8288) : plusieurs liens dans UN seul en-tête, séparés par des virgules.
// res.append('Link', …) enverrait une ligne par lien : c'est permis par HTTP, mais certains clients
// (Postman, Newman) ne lisent alors que la dernière, et rel="successor-version" disparaissait
// dès qu'une page suivante existait.
export function addLink(res, link) {
  const current = res.get('Link');
  res.set('Link', current ? `${current}, ${link}` : link);
}
