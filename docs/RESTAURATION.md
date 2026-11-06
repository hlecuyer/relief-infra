# Sauvegarde et restauration de RELIEF

Ce document dit ce qui est sauvegardé, où, et comment remettre le site en état si le serveur disparaît. Il est écrit pour quelqu'un qui n'a jamais vu le serveur.

## Ce qui est sauvegardé

Deux choses, tous les jours à 02:15, par `relief-backup` :

1. **Les données applicatives** de `/srv/relief` : le code et les fichiers de YesWiki, les médias et le contenu de Ghost.
2. **Les dumps SQL** des deux bases, écrits d'abord dans `/var/backups/relief/dumps`, puis inclus dans le snapshot.

Les bases ne sont **jamais** copiées fichier par fichier : un fichier InnoDB ouvert produit une sauvegarde qui ne redémarre pas. Le dump est cohérent et relisible.

Ce qui n'est pas sauvegardé : les images de conteneurs (elles se retéléchargent), `/srv/relief/backup` (les archives manuelles d'avant migration), la configuration Ansible (elle vit dans le dépôt Git), les journaux.

## Où

- Dépôt restic : bucket Scaleway `relief-backup`, région `fr-par`, endpoint `https://s3.fr-par.scw.cloud`.
- Chiffrement côté client : sans le mot de passe restic, les données sont illisibles, y compris par Scaleway.
- Rétention : 7 jours, 4 semaines, 6 mois.
- En service depuis le 06/11/2026 : premier snapshot de 548 Mo, test de restauration passé le même jour.
- Dumps locaux : 3 jours, pour une restauration rapide sans réseau.

Le mot de passe restic est dans le vault Ansible (`vault_restic_password`) **et** doit être au coffre partagé. Perdu, il n'y a plus de sauvegarde : c'est le seul secret qui compte vraiment.

## Vérifier que ça tourne

```bash
systemctl list-timers relief-backup.timer
systemctl status relief-backup.service
tail -40 /var/log/relief-backup.log
sudo /usr/local/sbin/relief-backup          # à la main
sudo /usr/local/sbin/relief-restore-test    # le test qui compte
```

`relief-restore-test` restaure le dernier snapshot dans `/var/tmp`, recharge les deux dumps dans des bases jetables (`--network none`), et compare le nombre de pages YesWiki, d'utilisateurs et d'articles Ghost avec la production. Il échoue si un écart apparaît. **À lancer une fois par mois**, et après tout changement de version d'une application.

Un échec de sauvegarde envoie un mail à `contact@relief-aura.fr` depuis `postmaster@relief-aura.fr`. C'est la seule supervision du serveur : si ce mail arrive, quelque chose est cassé.

## Restaurer après une perte totale

Sur un VPS neuf, dans cet ordre :

1. **Provisionner** avec Ansible : `ansible-playbook playbooks/site.yml` (rôle `common` d'abord avec `ansible_user=root`, puis `ansible_user=hugo`).
2. **Arrêter les applications** : `systemctl stop ghost yeswiki`.
3. **Poser les secrets restic** dans `/etc/relief/restic.env` (les mêmes que sur l'ancien serveur, depuis le vault).
4. **Lister les snapshots** : `restic snapshots`.
5. **Restaurer les fichiers** :
   ```bash
   restic restore latest --target / --include /srv/relief
   ```
6. **Restaurer les bases** : les dumps sont dans `/var/backups/relief/dumps` du snapshot.
   ```bash
   restic restore latest --target /tmp/restore --include /var/backups/relief/dumps
   systemctl start yeswiki-mariadb ghost-mysql
   zcat /tmp/restore/var/backups/relief/dumps/yeswiki-*.sql.gz | \
     podman exec -i yeswiki-mariadb sh -c 'exec mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" yeswiki'
   zcat /tmp/restore/var/backups/relief/dumps/ghost-*.sql.gz | \
     podman exec -i ghost-mysql sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" ghost'
   ```
7. **Redémarrer** : `systemctl start yeswiki ghost`, puis vérifier la page d'accueil et l'admin des deux applications.
8. **Relancer le test** : `relief-restore-test`.

Compte une heure, dont la moitié en téléchargement.

## Restaurer un seul fichier ou une seule page

```bash
restic snapshots                                   # choisir le snapshot
restic ls latest /srv/relief/ghost/content         # explorer
restic restore <id> --target /tmp/restore --include /srv/relief/ghost/content/images/2026/05
```

Pour une page YesWiki, il faut passer par la base : restaurer un dump dans une base jetable (comme le fait le test), y chercher la page, et la réinjecter par l'interface d'administration. Réécrire une ligne à la main dans la base est le dernier recours, pas le premier.

## Pièges connus

- **Les dumps portent la date du jour**, un seul fichier par base et par jour. Une restauration à J-3 prend le fichier du jour voulu, pas le plus récent.
- **`wakka.config.php` fait partie du snapshot** : il contient le mot de passe de la base. Si la base est restaurée dans un conteneur neuf avec un mot de passe différent, il faut soit restaurer la config avec les données, soit la régénérer par Ansible (elle n'est créée que si elle manque).
- **Le rôle Ansible refuse d'écraser `wakka.config.php`** : c'est volontaire, l'application y écrit sa version. Ne pas « corriger » ce comportement.
- **restic sort en code 3** quand un fichier disparaît pendant la lecture. Le snapshot reste valide, le script le signale et continue.
- **Une clé Scaleway en ajout seul casse la purge** : `forget --prune` supprime des objets. La clé doit avoir lecture, écriture et suppression, sur ce bucket uniquement.
