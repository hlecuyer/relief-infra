# relief-infra

Provisionnement et exploitation d'un VPS qui porte deux services : un site
YesWiki public et une newsletter Ghost, derrière Caddy, sur Podman.

Tout est décrit en Ansible. Ce que le playbook ne produit pas n'existe pas :
une machine reconstruite depuis ce dépôt et le coffre de secrets redonne la
même stack, sans intervention manuelle.

## Ce que ça installe

| Rôle | Contenu |
|---|---|
| `common` | utilisateur d'administration, SSH durci, ufw, fail2ban, swap, correctifs automatiques |
| `podman` | Podman, crun, netavark, réseau dédié, règles de confinement, timer de mise à jour |
| `caddy` | reverse proxy en quadlet, réseau hôte, ACME, en-têtes de sécurité |
| `ghost` | Ghost + MySQL 8 en quadlets séparés, publiés sur la boucle locale |
| `yeswiki` | image PHP 8.3 maison (aucune image officielle n'existe), code en volume, MariaDB |
| `backup` | restic vers un stockage objet, dumps SQL, timer quotidien, alerte mail, test de restauration |

## Démarrage

```bash
# environnement Python isolé
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/ansible-galaxy collection install -r requirements.yml

# inventaire : copier l'exemple, remplir l'IP, l'utilisateur et le port
cp inventory/hosts.example.yml inventory/hosts.yml

# clés publiques autorisées : les vraies vivent dans local.yml, ignoré par git
cp inventory/examples/local.example.yml inventory/group_vars/vps/local.yml
# puis éditer local.yml

# secrets : copier l'exemple et chiffrer
cp inventory/examples/vault.example.yml inventory/group_vars/vps/vault.yml
.venv/bin/ansible-vault encrypt inventory/group_vars/vps/vault.yml

# mot de passe du vault : à récupérer au coffre, jamais commité.
# ansible.cfg le lit dans .vault_pass, et échoue tant qu'il manque.
read -rs VAULT_PASS && printf '%s' "$VAULT_PASS" > .vault_pass && chmod 600 .vault_pass

# vérifier
.venv/bin/ansible vps -m ping
.venv/bin/ansible-playbook playbooks/site.yml --check --diff

# dérouler
.venv/bin/ansible-playbook playbooks/site.yml
```

Premier passage en `root` (clé fournie par l'hébergeur), puis basculer
`ansible_user` sur l'utilisateur d'administration et relancer : le rôle
`common` durcit SSH en dernier, exprès, pour qu'un échec avant laisse la
machine récupérable.

## Structure

```
├── ansible.cfg
├── inventory/
│   ├── hosts.example.yml          # IP, utilisateur, port
│   ├── examples/
│   │   ├── local.example.yml      # clés SSH autorisées (copie locale ignorée)
│   │   └── vault.example.yml      # liste des secrets attendus
│   └── group_vars/vps/
│       ├── main.yml               # variables non sensibles
│       └── vault.yml              # chiffré, jamais commité
├── playbooks/site.yml
├── roles/{common,podman,caddy,ghost,yeswiki,backup}/
└── docs/
```

## Secrets

Rien de sensible dans le dépôt. Les valeurs vivent dans un coffre partagé,
et sur le serveur dans des fichiers `0600`.

| Secret | Où |
|---|---|
| Clés SSH individuelles | poste de la personne |
| Clé de secours | coffre partagé, privée comprise |
| Mots de passe des bases | `vault.yml` chiffré et `/etc/relief/*.env` |
| Mot de passe restic | coffre partagé et `/etc/relief/restic.env` |
| Clés du stockage objet | coffre partagé et `/etc/relief/restic.env` |
| Mot de passe de la boîte mail | `vault.yml` chiffré |

Le dépôt ne contient aucun de ces secrets. Une reconstruction demande le
dépôt **et** l'accès au coffre : c'est volontaire.

## Documentation

| Fichier | À quoi il sert |
|---|---|
| `docs/ARCHITECTURE.md` | le contrat : ce qui tourne, pourquoi, réseau, disque, sécurité |
| `docs/EXPLOITATION.md` | les gestes du quotidien et les incidents fréquents |
| `docs/ACCES.md` | qui entre, avec quoi, et comment reprendre la main |
| `docs/BASCULE.md` | la mise en ligne d'un site déjà en place, avec retour arrière |
| `docs/RESTAURATION.md` | restaurer après une perte totale, et tester que ça marche |

## État

Stack en service depuis le 06/11/2026 : site YesWiki en 4.7.2 et Ghost 5.121.0
sur un VPS Debian 13, sauvegarde restic quotidienne avec restauration testée,
secrets au coffre. Ce dépôt est publié pour la passation : il contient tout ce
qu'il faut pour reprendre l'exploitation, sauf les secrets.
