# Bascule DNS de RELIEF

Le site tourne sur le serveur depuis le 06/11 en version de test. Ce document dit ce qui reste à faire le jour où le responsable du site donne son accord, dans l'ordre, et ce qui peut casser.

Durée : environ 30 minutes, dont 10 pour l'émission des certificats.

## Avant le jour J

- [ ] Le responsable du site a testé sur `https://<ip-avec-tirets>.sslip.io/` et donné son go
- [x] Bucket Scaleway `relief-backup` créé, clés dans le vault, `relief-backup.timer` actif, premier snapshot écrit et **restauration testée** le 06/11
- [ ] La boîte qui reçoit les alertes de sauvegarde est décidée (voir `ARCHITECTURE.md`, points ouverts)
- [ ] Le compte admin de Ghost est créé et Mailgun est configuré, sinon `newsletter.relief-aura.fr` n'a rien à montrer

## Le jour J

1. **Baisser le TTL de la zone** à 300 s sur `relief-aura.fr` et `newsletter.relief-aura.fr`, la veille. Un TTL à 3600 s rend un retour arrière très lent.
2. **Retirer les deux variables de test** dans `inventory/group_vars/vps/main.yml` : `caddy_test_target` et `yeswiki_public_url`. YesWiki doit repointer sur `https://relief-aura.fr/`.
3. **Passer Caddy en production** dans les mêmes variables : `caddy_sites_enabled: true`, `caddy_acme_ca: https://acme-v02.api.letsencrypt.org/directory`, `caddy_test_enabled: false`.
4. **Dérouler** `ansible-playbook playbooks/site.yml`. Caddy demande alors les certificats réels sur les noms publics, ce qui échoue tant que le DNS pointe encore ailleurs. C'est normal : c'est l'étape suivante qui les débloque.
5. **Basculer les enregistrements DNS** dans la zone OVH :
   - `relief-aura.fr` A → `<ip-du-vps>`
   - `newsletter.relief-aura.fr` A → `<ip-du-vps>`
   - `www` reste en CNAME vers l'apex
   - Ne pas toucher aux MX, à part pour ajouter SPF et DKIM Mailgun au moment de la configuration de Ghost
6. **Attendre la propagation** puis relancer `site.yml` si les certificats n'ont pas été émis au premier passage.
7. **Vérifier** : `https://relief-aura.fr/` répond 200 avec un certificat Let's Encrypt de production, `https://newsletter.relief-aura.fr/` répond 200, l'admin YesWiki est accessible, les pages clés s'ouvrent.
8. **Remonter le TTL** à 3600 s une semaine après.

## Retour arrière

Le retour arrière est DNS, pas serveur : remettre les anciens enregistrements. D'où le TTL bas. L'ancien hébergement OVH gratuit reste actif jusqu'au 21/05/2027, il ne sert plus qu'à la messagerie et au domaine.

Si c'est le serveur qui est en cause, le snapshot OVH et l'archive `pre-4.7.0` permettent de revenir à l'état du 06/11.

## Ce qui reste fragile après la bascule

- **Pas de monitoring** tant que les deux URL ne sont pas ajoutées à l'Uptime Kuma du homelab. Le mail d'échec de sauvegarde est la seule alerte du serveur.
- **Pas d'alerte disque** : seule la sauvegarde en échec signale la saturation.
- **La newsletter n'aura pas d'historique** : l'import Mailchimp vers Ghost ne reprend ni les campagnes ni les statistiques.
- **La version de YesWiki bouge vite** (4.6.7 → 4.7.2 en une journée de travail). Prévoir une revue de version par trimestre, avec dump préalable.
