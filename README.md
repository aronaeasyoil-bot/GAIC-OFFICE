# GAIC Office

Bureau en ligne de la Gulf Africa Investment Chamber.

- `index.html`, `partenaire.html`, `lib/` : les pages du site. Une modification poussée sur `main` est en ligne en une minute environ.
- `server/worker.js` : le serveur (Cloudflare Workers, base D1 `gaic-office`, fichiers KV). À redéployer s'il change.
- `server/schema.sql` : la structure de la base.

Ce dépôt est public : n'y mettez jamais de document, de mot de passe ni de donnée du bureau.
