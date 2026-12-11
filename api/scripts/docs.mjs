// Vérification de la documentation (S2, étape 5 / point de contrôle 3), API démarrée.
// Usage : npm run verif:docs (API_URL pour une autre adresse que http://localhost:3000).
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const API = process.env.API_URL ?? 'http://localhost:3000';
const local = readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8');
let ok = 0;
let ko = 0;
const check = (label, cond, detail = '') => {
  if (cond) ok++;
  else ko++;
  console.log(`${cond ? '✔' : '✘'} ${label}${!cond && detail ? ` → ${detail}` : ''}`);
};

const page = await fetch(`${API}/docs`);
const html = await page.text();
check('GET /docs renvoie la page Swagger UI (HTML)', page.status === 200 && html.includes('SwaggerUIBundle'), page.status);

const assets = await Promise.all(['swagger-ui.css', 'swagger-ui-bundle.js'].map((f) => fetch(`${API}/docs/${f}`)));
check('Les fichiers de Swagger UI sont servis en local (sans CDN)', assets.every((r) => r.status === 200) && !/https?:\/\//.test(html));

const served = await fetch(`${API}/openapi.yaml`);
const text = await served.text();
check('GET /openapi.yaml renvoie le contrat du dépôt, à l\'identique', served.status === 200 && text === local, served.status);

const spec = parse(text);
const declared = new Set((spec.tags ?? []).map((t) => t.name));
const ops = Object.entries(spec.paths).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m))
    .map(([m, op]) => ({ id: `${m.toUpperCase()} ${path}`, op })),
);
const untagged = ops.filter(({ op }) => !op.tags?.length || !op.tags.every((t) => declared.has(t))).map((o) => o.id);
check(`Les ${ops.length} opérations sont regroupées par un tag déclaré`, untagged.length === 0, untagged.join(', '));

const inline = ops.flatMap(({ id, op }) =>
  Object.entries(op.responses ?? {})
    .filter(([code, r]) => Number(code) >= 400 && !r.$ref)
    .map(([code]) => `${id} ${code}`),
);
check('Chaque réponse d\'erreur passe par components/responses ($ref)', inline.length === 0, inline.join(', '));

const problems = Object.entries(spec.components.responses).filter(([, r]) => r.content?.['application/problem+json']);
check(`Chaque schéma d'erreur est consultable (${problems.length} réponses problem+json décrites)`, problems.length > 0 && problems.every(([, r]) => r.content['application/problem+json'].schema));

console.log(`\nRésultat : ${ok} réussi(s), ${ko} échec(s)`);
process.exitCode = ko ? 1 : 0;
