# Rôle common

Base du VPS RELIEF : utilisateur d'administration, SSH par clé, pare-feu, swap,
correctifs automatiques. Rien d'applicatif ici, tout ce qui sert à joindre la
machine proprement et à la garder à jour.

## Ce que le rôle produit

- utilisateur `hugo` avec sudo sans mot de passe et clé publique déposée
- `PermitRootLogin no`, `PasswordAuthentication no` après vérification
- ufw : deny incoming, allow 22, 80, 443
- fail2ban sur sshd
- swap 2 Go, `vm.swappiness=10`
- unattended-upgrades : correctifs de sécurité seuls, redémarrage 04:45

## Ordre des tâches

Le durcissement SSH passe en dernier. Si le play échoue avant, l'accès root
initial reste ouvert et la machine est récupérable. Inverser cet ordre est la
façon la plus rapide de se verrouiller dehors.

## Variables

Voir `defaults/main.yml`. `admin_user` et `admin_ssh_keys` se surchargent dans
`inventory/group_vars/vps/main.yml`.
