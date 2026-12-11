// Documentation interactive (S2, étape 5) : Swagger UI servi par l'API elle-même, à partir du contrat
// openapi.yaml du dépôt (design-first : le contrat reste la source de vérité, on ne le génère pas).
// Les fichiers de Swagger UI viennent du paquet swagger-ui-dist : aucun CDN, aucun service en ligne.
import { Router, static as serveStatic } from 'express';
import { fileURLToPath } from 'node:url';
import swaggerUiDist from 'swagger-ui-dist';

const CONTRACT = fileURLToPath(new URL('../../openapi.yaml', import.meta.url));

const PAGE = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <title>API Orbitale – documentation</title>
  <link rel="stylesheet" href="/docs/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="/docs/swagger-ui-bundle.js"></script>
  <script src="/docs/swagger-ui-standalone-preset.js"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: '/openapi.yaml',
      dom_id: '#swagger-ui',
      deepLinking: true,
      docExpansion: 'list',
      validatorUrl: null, // pas de validateur en ligne : le contrat n'est jamais envoyé à un service externe
      presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
      layout: 'StandaloneLayout',
    });
  </script>
</body>
</html>`;

export function docsRouter() {
  const r = Router();
  // Le contrat tel qu'il est écrit dans le dépôt
  r.get('/openapi.yaml', (req, res) => res.type('application/yaml; charset=utf-8').sendFile(CONTRACT));
  // La page Swagger UI, puis ses fichiers statiques (CSS, JS)
  r.get(['/docs', '/docs/'], (req, res) => res.type('html').send(PAGE));
  r.use('/docs', serveStatic(swaggerUiDist.getAbsoluteFSPath(), { index: false }));
  return r;
}
