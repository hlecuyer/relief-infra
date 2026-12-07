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

   Piège vérifié le 25/11 : retirer la variable ne suffit pas sur une instance déjà installée. Le rôle n'écrit `wakka.config.php` que s'il manque (`force: false`, pour ne pas écraser les migrations de l'application), donc `base_url` reste figé sur l'ancienne adresse et l'apex redirige vers `sslip.io`. Après le run :

   ```bash
   f=/srv/relief/yeswiki/src/wakka.config.php
   cp $f $f.bak-$(date +%Y%m%d) && sed -i "s#https://141-94-26-140.sslip.io/?#https://relief-aura.fr/?#" $f
   systemctl restart yeswiki
   ```
3. **Passer Caddy en production** dans les mêmes variables : `caddy_sites_enabled: true`, `caddy_acme_ca: https://acme-v02.api.letsencrypt.org/directory`, `caddy_test_enabled: false`.
4. **Dérouler** `ansible-playbook playbooks/site.yml`. Caddy demande alors les certificats réels sur les noms publics, ce qui échoue tant que le DNS pointe encore ailleurs. C'est normal : c'est l'étape suivante qui les débloque.
5. **Basculer les enregistrements DNS** dans la zone OVH, un par un, selon la table de la section suivante. Ne pas toucher aux MX tant que Mailgun n'est pas configuré
6. **Attendre la propagation** puis relancer `site.yml` si les certificats n'ont pas été émis au premier passage.
7. **Vérifier** : `https://relief-aura.fr/` répond 200 avec un certificat Let's Encrypt de production, `https://newsletter.relief-aura.fr/` répond 200, l'admin YesWiki est accessible, les pages clés s'ouvrent. L'apex redirige vers `?PagePrincipale`, c'est le comportement normal de YesWiki ; une redirection vers `sslip.io` signale que l'étape 2 n'a pas été faite.
8. **Remonter le TTL** à 3600 s une semaine après.

## Les enregistrements, un par un

État de la zone relevé le 09/11/2026 sur `ns19.ovh.net`, et valeur cible de chacun. La colonne « quand » dit si l'enregistrement part au jour J, au moment de Mailgun, ou tout de suite.

| Nom | Type | Valeur actuelle | Valeur cible | Quand |
|---|---|---|---|---|
| `relief-aura.fr` | A | `213.186.33.5` (mutualisé OVH) | IP du VPS | jour J |
| `www.relief-aura.fr` | A | `213.186.33.5` | supprimer, puis CNAME vers `relief-aura.fr` | jour J |
| `newsletter.relief-aura.fr` | A | absent | IP du VPS | jour J |
| `relief-aura.fr` | TXT (redirection OVH) | `2\|http://reliefmanu.freeboxos.fr:48085/?PagePrincipale` | supprimer | jour J |
| `relief-aura.fr` | MX | `mx1`, `mx2`, `mx3.mail.ovh.net` | inchangé, la messagerie ne bouge pas | jamais |
| `relief-aura.fr` | TXT (SPF) | `v=spf1 include:mx.ovh.com ~all` | ajouter `include:mailgun.org` avant `~all` | config Mailgun |
| `k1._domainkey.relief-aura.fr` | TXT (DKIM) | absent | valeur fournie par Mailgun | config Mailgun |
| `email.relief-aura.fr` | CNAME (tracking) | absent | `mailgun.org` | config Mailgun |
| `mg.relief-aura.fr` | MX 10 | absent | `mxa.mailgun.org` puis `mxb.mailgun.org` | config Mailgun |
| `_dmarc.relief-aura.fr` | TXT | **absent** | `v=DMARC1; p=none; rua=mailto:contact@relief-aura.fr` | jour J |

Deux remarques sur le relevé :

- **`www` est un A, pas un CNAME.** Le CNAME ne se pose qu'après suppression de l'enregistrement A existant, sinon OVH refuse (un CNAME ne cohabite avec rien d'autre sur le même nom).
- **Le TXT `2|…` est une redirection OVH vers le NAS d'Emmanuel.** Elle porte le nom de l'apex : tant qu'elle est en place, la racine ne peut pas servir YesWiki. À supprimer au jour J, pas avant.

## Ce qui bloque la délivrabilité aujourd'hui (constat du 09/11)

Les deux invitations Ghost du 06/11 (Baptiste et Emmanuel) ne sont jamais arrivées, ni en boîte ni en spam côté iCloud. La cause est côté domaine, pas côté Ghost :

- **Aucun DKIM** : testé sur `default`, `ovhmo`, `mail`, `k1`, `smtp`, `s1`, rien n'existe. OVH permet de l'activer depuis le panneau MX Plan, c'est un TXT à poser et une signature que leur SMTP applique ensuite.
- **Aucun DMARC** : ni en `p=none`, ni autre. Sans DMARC, iCloud n'a aucune raison de faire confiance à un domaine qui envoie depuis un sous-domaine technique (`sslip.io`), avec un certificat de test.
- **SPF partiel** : `include:mx.ovh.com` couvre l'envoi OVH, ce qui suffit pour le transactionnel, mais rien ne couvre Mailgun tant que l'include n'est pas ajouté.

Tant que ces trois points ne sont pas réglés, tout mail transactionnel émis depuis Ghost vers iCloud, Gmail ou Outlook peut disparaître sans trace. La règle pratique : **ne pas remettre les invitations par mail avant la pose du DKIM et du DMARC, et passer par un autre canal en attendant.**

**Décision du 09/11 : rien ne part avant le jour J.** DKIM, DMARC, SPF Mailgun et la bascule des A se posent dans la même fenêtre, au go d'Emmanuel. Trois raisons : la zone est touchée une seule fois, un TTL bas n'est utile que ce jour là, et poser DKIM avant Mailgun obligerait à revenir dessus pour l'include SPF.

## Retour arrière

Le retour arrière est DNS, pas serveur : remettre les anciens enregistrements. D'où le TTL bas. L'ancien hébergement OVH gratuit reste actif jusqu'au 21/05/2027, il ne sert plus qu'à la messagerie et au domaine.

Si c'est le serveur qui est en cause, le snapshot OVH et l'archive `pre-4.7.0` permettent de revenir à l'état du 06/11.

## Ce qui reste fragile après la bascule

- **Pas de monitoring** tant que les deux URL ne sont pas ajoutées à l'Uptime Kuma du homelab. Le mail d'échec de sauvegarde est la seule alerte du serveur.
- **Pas d'alerte disque** : seule la sauvegarde en échec signale la saturation.
- **La newsletter n'aura pas d'historique** : l'import Mailchimp vers Ghost ne reprend ni les campagnes ni les statistiques.
- **La version de YesWiki bouge vite** (4.6.7 → 4.7.2 en une journée de travail). Prévoir une revue de version par trimestre, avec dump préalable.
