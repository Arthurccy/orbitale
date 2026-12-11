// Curseur de pagination (S5) : position opaque « après (startsAt, id) », encodée en base64url.
// Le client le renvoie tel quel ; seul le serveur le fabrique et le lit.

export const encodeCursor = (row) => Buffer.from(JSON.stringify([row.starts_at, row.id])).toString('base64url');

// Renvoie { startsAt, id }, ou undefined si le curseur est illisible.
export function decodeCursor(text) {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
    if (!Array.isArray(value) || value.length !== 2) return undefined;
    const [startsAt, id] = value;
    if (typeof startsAt !== 'string' || Number.isNaN(Date.parse(startsAt)) || typeof id !== 'string' || !id) return undefined;
    return { startsAt, id };
  } catch {
    return undefined;
  }
}
