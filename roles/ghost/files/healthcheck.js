// Healthcheck Ghost, appelé par le HEALTHCHECK du quadlet.
//
// Ghost force le HTTPS : derrière Caddy il reçoit X-Forwarded-Proto https et
// répond 200, sans cet en-tête il renvoie 301 vers l'URL publique.
//
// Ce script existe en fichier et pas en ligne de commande parce que podman
// exécute HealthCmd via /bin/sh -c : des guillemets imbriqués y cassaient la
// commande (vérifié le 28/10, "Unterminated quoted string"). Un fichier dans
// le volume évite tout échappement.
//
// Pourquoi node : l'image Ghost ne contient ni wget ni curl, mais node est
// toujours là.

const http = require('http');

const port = Number(process.env.GHOST_PORT || 2368);
const host = process.env.GHOST_PUBLIC_HOST || 'localhost';

const req = http.get(
  {
    host: '127.0.0.1',
    port,
    path: '/',
    timeout: 5000,
    headers: {
      'X-Forwarded-Proto': 'https',
      'Host': host,
    },
  },
  (res) => {
    res.resume();
    process.exit(res.statusCode === 200 ? 0 : 1);
  },
);

req.on('timeout', () => {
  req.destroy();
  process.exit(1);
});

req.on('error', () => process.exit(1));
