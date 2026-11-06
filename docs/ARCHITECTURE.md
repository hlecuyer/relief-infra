# Architecture du VPS RELIEF

Un seul serveur porte deux services : le site public `relief-aura.fr` (YesWiki) et l'infolettre `newsletter.relief-aura.fr` (Ghost). Ce document dit ce qui tourne, pourquoi, et comment y accéder. Il est écrit pour être lu par quelqu'un qui reprend le serveur sans avoir parlé à Hugo.

Document de conception d'origine : `Second Cerveau/1 PROJETS/Relief/Architecture hebergement.md`.

## 1. Décisions cadrantes

| Sujet | Décision | Raison |
|---|---|---|
| Hébergement | VPS OVH-1 2027, 2 vCore / 4 Go RAM / 40 Go NVMe | Ghost exige Node.js, YesWiki une base SQL : aucun mutualisé ne fournit les deux. 2 Go tombe en OOM avec 18 000 abonnés |
| Datacenter | Gravelines (France) | Souveraineté, RGPD simple, latence |
| OS | Debian 13 (trixie), image nue | Tout est piloté par Ansible |
| Propriété | Compte OVH `ar281718-ovh` « Relief Aura » | L'association est propriétaire, pas un individu. Leçon du site perdu en 2024 |
| Runtime | Podman + quadlets | Même motif que le homelab, déjà éprouvé |
| Reverse proxy | Caddy | HTTPS automatique, config lisible |
| Découpage | Ghost sur sous-domaine, YesWiki à la racine | Éviter un reverse proxy en sous-répertoire |
| Sauvegarde | restic vers bucket Scaleway `relief-backup` | Hors site, chiffré côté client, fournisseur distinct d'OVH |
| Snapshot OVH | Actif, hors stratégie de sauvegarde | Rétention courte, même fournisseur, restauration machine entière |
| Déploiement | Ansible (`relief-infra`) | Reproductible et reprenable par un tiers |

Coût : un VPS d'entrée de gamme, plus quelques centimes de stockage objet.

## 2. Nommage et DNS

Zone DNS chez OVH, sur le même compte que le VPS.

| Nom | Type | Cible | Rôle |
|---|---|---|---|
| `relief-aura.fr` | A + AAAA | IP du VPS | YesWiki, site public |
| `www.relief-aura.fr` | CNAME | `relief-aura.fr` | Redirection vers l'apex |
| `newsletter.relief-aura.fr` | A + AAAA | IP du VPS | Ghost |
| `contact@relief-aura.fr` | MX inchangé | OVH | La messagerie ne bouge pas |

Règles :

- MX intouchables sans avoir noté l'état d'origine.
- SPF et DKIM Mailgun ajoutés au moment de la configuration de Ghost, jamais avant : un SPF cassé coupe le mail de contact.
- TTL à 300 s la veille d'une bascule, remis à 3600 s une semaine après.

## 3. Schéma

```
                    Internet
                       |
                 80 / 443 (seuls ports entrants)
                       |
              +--------v---------+
              |  Caddy (hôte)    |  TLS auto, HSTS, logs JSON
              +----+--------+----+
                   |        |
     newsletter.*  |        |  relief-aura.fr
                   v        v
          +---------+--+  +--+-----------+
          | Ghost      |  | YesWiki      |
          | 2368       |  | 8081         |
          +-----+------+  +------+-------+
                |                |
          +-----v------+  +------v-------+
          | MySQL 8    |  | MariaDB      |
          +------------+  +--------------+
                \                /
                 \   volumes    /
                  v            v
             /srv/relief/...  (données persistantes)
                       |
                 restic 02:00
                       |
                       v
        Scaleway Object Storage, bucket relief-backup (fr-par)
```

Deux bases séparées volontairement : Ghost n'est supporté que sur MySQL 8, YesWiki tourne très bien sur MariaDB. Les faire cohabiter ferait gagner 200 Mo de RAM pour une source de panne de plus.

## 4. Composants

### 4.1 Caddy

- Quadlet en `Network=host`. Sur un VPS sans LAN ni WireGuard, ça évite le piège netavark/ufw.
- Écoute 80 et 443 seulement. Les conteneurs applicatifs sont sur `127.0.0.1`.
- Config montée par répertoire, jamais par fichier : un montage de fichier garde l'ancien inode et le reload relirait l'ancienne config.
- En-têtes : HSTS, `X-Content-Type-Options`, `Referrer-Policy`. Logs JSON dans `/opt/caddy/logs`.
- Site de test HTTP (8080) et HTTPS (sslip.io) disponibles tant que `caddy_sites_enabled: false` : ils servent à valider la chaîne TLS avant le DNS.

### 4.2 Ghost

- Image épinglée sur une mineure précise, jamais `latest`.
- MySQL 8 dans son propre conteneur, mot de passe vaulté.
- Volume persistant `/srv/relief/ghost/content` : images, thèmes, fichiers. C'est le cœur de la sauvegarde.
- `MemoryMax=1500M` : au-delà, Ghost redimensionne des images en boucle, mieux vaut le tuer que de faire tomber MySQL.
- Exclu de l'auto-update : mise à jour manuelle, dump préalable, tag précédent noté.
- **Mail transactionnel** : SMTP OVH, `ssl0.ovh.net:465`, boîte `postmaster@relief-aura.fr`. Vérifié de bout en bout le 06/11 (mail de réinitialisation reçu). Le renommage en `ghost@` a été refusé par OVH ; l'offre MX Plan ne permet qu'une boîte, `contact@` étant déjà prise.
- **Mail de masse** : restera Mailgun, OVH ne tient pas 18 000 destinataires (plafond horaire et réputation du domaine).

### 4.3 YesWiki

- **Il n'existe pas d'image officielle YesWiki** (Docker Hub, ghcr.io, GitLab, Quay : tous les tirages répondent « access denied » ou « manifest unknown », vérifié le 06/11/2026). La note de conception prévoyait une image officielle épinglée : l'hypothèse était fausse.
- Image maison `localhost/relief/php-yeswiki:8.3` : PHP 8.3 + Apache, extensions `mysqli`, `pdo_mysql`, `gd`, `mbstring`, `zip`, `intl`, `exif`, `opcache`. **Aucun code applicatif dedans.**
- Le code du site vit dans `/srv/relief/yeswiki/src` et est monté en volume. Mettre à jour YesWiki = remplacer ce répertoire, pas reconstruire l'image.
- Restauration en **4.6.7**, la version du site d'origine, puis mise à jour en **4.7.2** le 06/11 depuis l'interface d'administration (MAJ / extensions), avec un dump et une archive pris avant. Les 30 migrations sont jouées, le site répond, 239 pages en base.
- `wakka.config.php` **appartient à l'application** : les migrations et l'interface y écrivent (version, clés ajoutées comme `activitypub_profiles`). Ansible ne le crée que s'il manque, jamais il ne l'écrase.
- MariaDB dans son propre conteneur, collation `utf8mb4_general_ci` comme la base d'origine.
- `MemoryMax=512M`, port `127.0.0.1:8081` seulement.
- Contenu de `/srv/relief/yeswiki/src` : le code, `custom/` (le site tel qu'il a été livré), `files/` (les médias), `private/`. Perdre ce répertoire et la base, c'est perdre le site.

### 4.4 Sauvegarde

- `restic` vers le bucket Scaleway `relief-backup`, chiffré côté client : sans le mot de passe restic, les données sont illisibles, Scaleway compris.
- **En service depuis le 06/11** : dépôt initialisé, premier snapshot de 548 Mo, compression 2,1x, `check` sans erreur, timer actif à 02:15. La clé API est scopée au projet Scaleway DSI (la console n'offre pas de scope par bucket) : risque assumé, à corriger par un projet dédié si RELIEF prend son autonomie.
- **Les bases sont dumpées, pas copiées.** Un fichier InnoDB ou Aria ouvert produit une sauvegarde qui ne redémarre pas. `mariadb-dump` et `mysqldump` écrivent dans `/var/backups/relief/dumps`, avec contrôle du marqueur de fin pour détecter un dump tronqué.
- Le snapshot contient `/srv/relief` (code, médias, contenu) et les dumps. `/srv/relief/backup` est exclu : archives manuelles d'avant migration, sans intérêt quotidien.
- Timer `relief-backup.timer` à 02:15, `Persistent=true` : un serveur éteint rattrape au démarrage. Rétention 7 jours, 4 semaines, 6 mois, puis `check` sur 5 % des données.
- Un échec envoie un mail à `contact@relief-aura.fr` par msmtp OVH. C'est la seule supervision du serveur.
- `relief-restore-test` restaure le dernier snapshot dans `/var/tmp`, recharge les dumps dans des bases jetables sans réseau et **compare les volumes avec la production** (pages YesWiki, utilisateurs, articles Ghost). Une sauvegarde jamais rechargée est une hypothèse. À lancer une fois par mois.
- Procédure complète : `docs/RESTAURATION.md`.

### 4.5 Monitoring

Un seul dispositif : **un check uptime depuis l'extérieur**. L'Uptime Kuma du homelab de Hugo teste `https://relief-aura.fr` et `https://newsletter.relief-aura.fr`, alerte par mail en cas de non-réponse. Rien n'est exposé côté RELIEF.

Rien d'autre sur le VPS : pas de Prometheus, pas de Grafana, pas d'exporters. Disproportionné pour deux sites sur 4 Go.

Conséquence assumée : la saturation disque n'a pas d'alerte dédiée. Elle se manifeste par un backup restic en échec, lui-même signalé par mail. Le plan de disque garde ~20 Go de marge pour que ce signal arrive tard.

## 5. Plan de disque (40 Go)

| Poste | Estimation |
|---|---|
| Debian + paquets | 4 Go |
| Images de conteneurs | 3 Go |
| Ghost : médias et contenu | 2 Go (croît) |
| Bases MySQL + MariaDB | 1 Go |
| Cache restic (index, snapshots) | 5 Go |
| Logs et marge | 3 Go |
| **Engagé** | **18 Go** |

Alerte à 75 % pour ne pas découvrir la saturation par un incident. Swap : 2 Go, `vm.swappiness=10`.

## 6. Sécurité

Voir `ACCES.md` pour le modèle d'accès complet.

- SSH par clé uniquement, `PasswordAuthentication no`, `PermitRootLogin no`, port 49152.
- `ufw` deny incoming, ports 49152 / 80 / 443 / 443-udp.
- `fail2ban` sur sshd, 4 tentatives, ban 1 h.
- `unattended-upgrades` sur les origines Debian et Debian-Security, redémarrage automatique à 04:45 (hors backup de 02:00).
- Aucun port applicatif publié hors Caddy.
- Comptes admin Ghost et YesWiki en mot de passe fort, 2FA quand l'outil le permet.

Point de vigilance spécifique à Debian 13 et Ubuntu récent : `sshd` peut être lancé par activation de socket (`ssh.socket`), qui ignore le `Port` de `sshd_config`. Le rôle `common` pose un drop-in `ListenStream` avant de toucher au pare-feu et vérifie que le port écoute réellement. Sans ça, on autorise un port où rien n'écoute et on se coupe l'accès.

## 7. Dépôt Ansible

```
relief-infra/
├── ansible.cfg
├── inventory/
│   ├── hosts.yml
│   └── group_vars/vps/
│       ├── main.yml       # variables non sensibles
│       └── vault.yml      # secrets (ansible-vault)
├── playbooks/
│   ├── site.yml           # provisionnement complet
│   ├── deploy.yml         # mise à jour applicative (à écrire)
│   └── restore.yml        # restauration restic (à écrire)
├── roles/
│   ├── common/            # utilisateur, SSH, ufw, fail2ban, swap, correctifs
│   ├── podman/            # podman, crun, netavark, timer auto-update
│   ├── caddy/             # quadlet + Caddyfile
│   ├── ghost/             # quadlet ghost + mysql
│   ├── yeswiki/           # à écrire
│   └── backup/            # à écrire
├── docs/
└── scripts/
```

Le rôle `common` est adapté du homelab, pas copié : pas de règles ufw pour les réseaux internes, pas de syncthing. `msmtp` reste pour un seul usage, envoyer le mail d'échec de sauvegarde, puisqu'il n'y a pas de Grafana pour le faire.

Deux passages obligatoires : le premier en `root` sur le port 22 (avant durcissement), le second en `hugo` sur le port 49152. Le second passage prouve que le durcissement n'a pas coupé la main.

Secrets vaultés : mots de passe MySQL et MariaDB, clé Mailgun, clés Scaleway, passphrase restic, mot de passe admin Caddy.

## 8. Sauvegarde

**Cible** : bucket Scaleway `relief-backup`, région `fr-par`, distinct du bucket du homelab. Les permissions Scaleway ne se restreignent pas à un bucket : la séparation passe par le bucket, jamais par la clé. Un VPS RELIEF compromis ne doit pas pouvoir effacer les sauvegardes personnelles de Hugo.

Deux clés IAM : une clé serveur (lecture, écriture, suppression, nécessaire au verrou restic), une clé admin sur le poste de Hugo pour la rétention.

**Contenu d'un snapshot** :

1. Dump MySQL Ghost
2. Dump MariaDB YesWiki
3. `/srv/relief/ghost/content`
4. `/srv/relief/yeswiki/custom` et `files`
5. `/opt/caddy/etc` et `/opt/caddy/data`
6. `/etc/containers/systemd` (les quadlets, pour ne pas dépendre de git)

**Politique** : quotidien à 02:00, `flock` contre les exécutions simultanées, `trap ERR` qui déclenche un mail via `msmtp`, rétention 7 quotidiennes / 4 hebdomadaires / 6 mensuelles, `restic check --read-data-subset=1/10` une fois par semaine, test de restauration complet avant de déclarer la sauvegarde opérationnelle puis une fois par an.

**Le snapshot OVH ne remplace pas restic.** Il vit chez OVH, donc il disparaît avec le compte ou en cas d'impayé (scénario du site perdu), sa rétention se compte en jours, et il restaure la machine entière. Son usage réel : le rollback rapide après une casse système.

## 9. Mises à jour

- Timer podman auto-update toutes les 6 h pour Caddy et les images non critiques.
- Ghost et YesWiki exclus : version fixée, mise à jour manuelle après lecture des notes de version, dump préalable.
- Debian : correctifs de sécurité automatiques, redémarrage nocturne si un noyau l'exige.

## 10. Ordre de mise en service

1. ~~Payer le VPS~~ (fait, compte `ar281718-ovh`)
2. ~~Provisionner le serveur~~ (`ansible-playbook playbooks/site.yml`)
3. Créer le bucket Scaleway et les deux clés IAM
4. Vérifier Caddy et le HTTPS sur un domaine de test
5. Déployer Ghost, créer le compte admin, configurer Mailgun, envoyer un mail de test
6. Vérifier SPF et DKIM avant tout import d'abonnés
7. Importer la sauvegarde YesWiki d'origine
8. Basculer le DNS (TTL à 300 s la veille)
9. Vérifier la sauvegarde, tester une restauration, écrire la date dans `RESTAURATION.md`
10. Déposer les accès dans le coffre partagé, cf. `ACCES.md`

## 11. Points ouverts

- **Mailgun** : Ghost n'envoie ses newsletters en masse qu'avec Mailgun, le fournisseur est donc clos. Reste la forme : le compte mutualisé TiBillet accepte-t-il un domaine de plus, avec une clé d'envoi limitée au domaine ? Sinon compte dédié. Le DNS ne bouge pas avant la réponse.
- **Import Mailchimp vers Ghost** : Ghost importe des CSV d'abonnés, pas les campagnes ni les statistiques. La perte de l'historique doit être dite à la personne qui tient la liste avant la bascule.
- **Adresse d'alerte** : `contact@relief-aura.fr` est lu par plusieurs personnes. Boîte dédiée, ou adresse de Hugo pour commencer.
- **Licence Elegant Themes** : sans objet avec YesWiki, à clore côté Relief pour éviter un prélèvement inutile.
