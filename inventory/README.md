# Inventory RELIEF

Un seul hôte : le VPS OVH de l'association, compte `ar281718-ovh`.
Le VPS-1 2027 est commandé le 28/10/2026, l'IP sera connue à la livraison.

## Remplir avant le premier play

```yaml
all:
  children:
    vps:
      hosts:
        relief-vps:
          ansible_host: <IP fournie par OVH>
          ansible_user: root          # premier contact, clé ou mot de passe
          ansible_port: 22
```

Après le premier passage de `roles/common`, l'accès passe par `hugo` en clé
publique et root est fermé. Mettre alors `ansible_user: hugo` dans l'inventory :
le play suivant se connecte avec le compte d'administration, ce qui prouve que
le durcissement n'a pas coupé la main.

## Secrets

`inventory/group_vars/vps/vault.yml`, chiffré par `ansible-vault` avec la
passphrase de `.vault_pass` (fichier local, jamais commité, à déposer dans le
coffre partagé RELIEF en fin de chantier).

Éditer : `ansible-vault edit inventory/group_vars/vps/vault.yml`
