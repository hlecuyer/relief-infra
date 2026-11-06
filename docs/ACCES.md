# Accès au serveur

Qui peut entrer, avec quoi, et comment reprendre la main si quelqu'un disparaît. Ce document doit rester lisible en situation d'urgence.

Voir `ARCHITECTURE.md` section 6 pour le durcissement SSH.

## Le principe

Aucun accès ne doit dépendre d'une seule personne. Trois niveaux, trois usages, trois révocations possibles.

| Niveau | Quoi | Où vit la partie privée | Sert à | Révocation |
|---|---|---|---|---|
| Individuel | une paire SSH par personne | poste de la personne | le travail quotidien | retirer sa ligne d'`authorized_keys` |
| Secours | paire `relief-breakglass` | coffre partagé | reprendre la main si les clés individuelles sont perdues | remplacer la ligne et régénérer la paire |
| Exploitation | secrets applicatifs (base, restic, objet) | coffre partagé | restaurer, migrer, repartir | rotation |

## État à date

| Accès | Porteur actuel | Déposé au coffre | À faire |
|---|---|---|---|
| Clé SSH individuelle | administrateur en poste | non, par nature | rien |
| Paire `relief-breakglass` | coffre partagé | oui | rien, sauf rotation si compromise |
| Coffre partagé | instance Vaultwarden de l'organisation, coadministrée | s.o. | vérifier que chaque personne qui doit reprendre y a accès |
| Compte d'administration sur le serveur | administrateur en poste, sudo NOPASSWD | s.o. | ajouter un second compte si le relais se fait à deux |
| Mot de passe root | fermé en SSH (`PermitRootLogin no`), secours par la console OVH | oui | rien |
| Mot de passe restic | coffre partagé | oui | rien |
| Clés d'accès objet (Scaleway) | coffre partagé + `/etc/relief/restic.env` | oui | rien |

## Générer la paire de secours

Sur un poste, jamais sur le serveur : une clé privée générée sur la machine laisse une trace dans l'historique et dans les fichiers temporaires.

```bash
ssh-keygen -t ed25519 -C "relief-breakglass@$(date +%Y)" -f ~/.ssh/relief_breakglass -N ''
# la privée va au coffre, la publique au serveur
```

Puis, depuis un accès valide :

```bash
ssh-copy-id -i ~/.ssh/relief_breakglass.pub -p <port-ssh> <utilisateur>@<ip-du-vps>
```

Vérifier que la clé fonctionne, puis seulement déposer `~/.ssh/relief_breakglass` dans le coffre et supprimer la copie locale :

```bash
shred -u ~/.ssh/relief_breakglass
```

Une clé de secours gardée sur le poste n'est pas une clé de secours, c'est une seconde clé individuelle.

## Coffre partagé

Le coffre est une instance Vaultwarden de l'organisation. Trois conséquences à assumer explicitement :

1. **La personne qui doit reprendre la main doit avoir un compte sur cette instance**, avec accès à la collection qui porte les secrets du projet. Un mot de passe dicté au téléphone ne survit pas à une absence.
2. **La privée de secours ne doit exister qu'à un seul endroit** : le coffre. Pas de copie dans un dossier synchronisé, pas de pièce jointe dans un mail.
3. **Si l'administrateur disparaît, le coffre doit rester administrable par quelqu'un d'autre.** C'est le point d'ancrage stable. À vérifier concrètement, pas à supposer.

Alternative si l'instance elle-même est jugée trop dépendante : une copie scellée de l'export du coffre, avec une date de péremption et une procédure de réouverture écrite. Ne pas improviser ce point le jour de l'incident.

## Comptes applicatifs

Les comptes d'administration de Ghost et de YesWiki ne sont pas des accès système, mais ils valent la même chose en pratique : qui les a peut publier au nom de l'organisation.

- **Ghost** : le compte propriétaire porte une adresse de l'organisation, pas une adresse personnelle. Il ne peut pas être supprimé et détient les intégrations. Chaque personne qui écrit a son propre compte, avec le rôle le plus juste (voir `EXPLOITATION.md`).
- **YesWiki** : les comptes importés de l'ancienne instance ont des mots de passe hashés provenant de l'ancien serveur, inutilisables en l'état : il faut en réinitialiser un avant la remise en ligne. La table `yeswiki_users` n'a **pas** de colonne admin, les droits viennent des ACL de pages, pas du compte.
- **Messagerie** : les MX restent chez le fournisseur du domaine, l'envoi transactionnel passe par la boîte du domaine.

## Voir le site avant la bascule DNS

YesWiki n'écoute que sur `127.0.0.1:8081` et le vhost public est désactivé (`caddy_sites_enabled: false`) tant que le DNS n'est pas basculé. Trois façons d'y accéder avant :

1. **Tunnel SSH** : `ssh -N -L 8081:127.0.0.1:8081 -p <port-ssh> <utilisateur>@<ip-du-vps>`, puis `http://localhost:8081/`. Limite : YesWiki redirige vers son `base_url`, donc la page ne s'affichera pas tant que ce champ pointe sur le domaine public.
2. **Vhost de test sslip.io** (`<ip-avec-tirets>.sslip.io`) : Caddy émet un certificat staging, l'accès passe par le vrai reverse proxy. Il faut faire pointer `base_url` sur ce nom le temps du test.
3. **Bascule DNS** : la seule voie qui ne demande aucun réglage temporaire, à faire quand le site est validé.

Conséquence à retenir : `base_url` est le champ qui décide de l'adresse que YesWiki considère comme la sienne. Tant qu'on teste sur une autre adresse, c'est lui qu'il faut changer, pas le DNS.

### Accès de test

- URL : `https://<ip-avec-tirets>.sslip.io/?ParametresUtilisateur`, certificat staging (avertissement navigateur à accepter)
- Réglé par deux variables **temporaires** dans `inventory/group_vars/vps/main.yml` : `caddy_test_target: yeswiki` et `yeswiki_public_url`
- À retirer le jour de la bascule DNS, sinon le site de test continue de servir YesWiki et `base_url` reste sur sslip.io
- Le contenu est lisible publiquement à cette adresse : les pages ont des ACL de lecture `*`

## En cas de perte totale d'accès SSH

1. Console KVM du panneau du fournisseur (VPS, console). Login `root` avec le mot de passe de secours du coffre.
2. Vérifier que `sshd` écoute sur le port attendu : `ss -tlnp | grep ssh`.
3. Réparer, puis re-tester depuis l'extérieur avant de refermer la session console.
4. Si la console ne répond pas non plus : mode rescue du fournisseur, montage de la partition, correction du fichier fautif, redémarrage.

Piège déjà rencontré : sur une image Ubuntu, `ssh.socket` écoute en dur sur le 22 et ignore le `Port` de `sshd_config`. Le rôle `common` gère les deux cas.
