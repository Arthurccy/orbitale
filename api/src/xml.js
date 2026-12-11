// Représentation XML d'une ressource (S5, négociation de contenu) : <event><id>…</id>…</event>.
// Les caractères spéciaux sont échappés ; null donne un élément vide, un objet des éléments imbriqués.
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
export const escapeXml = (text) => String(text).replace(/[&<>"']/g, (c) => ESCAPES[c]);

const element = (name, value) => {
  if (value === null || value === undefined) return `<${name}/>`;
  if (typeof value === 'object') return `<${name}>${Object.entries(value).map(([k, v]) => element(k, v)).join('')}</${name}>`;
  return `<${name}>${escapeXml(value)}</${name}>`;
};

export const toXml = (root, value) => `<?xml version="1.0" encoding="UTF-8"?>\n${element(root, value)}`;
