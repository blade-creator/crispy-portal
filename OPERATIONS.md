# Guide d'exploitation — Crispy Portal

Ce guide est orienté **tâches** : que faire face à une situation donnée, sans
nécessiter de compétences de développeur. Pour l'installation initiale, voir
`DEPLOYMENT.md`. Pour la configuration SSO/vignettes, voir `ADMINISTRATION.md`.

---

## « Ça ne fonctionne plus » → diagnostic en 30 secondes

```bash
sudo ops/doctor.sh
```

Ce script vérifie tout (conteneurs, base de données, cluster Patroni, certificat
TLS, espace disque, dernière sauvegarde) et affiche ✅/❌ avec, pour chaque
problème, la commande exacte à exécuter.

Voir aussi le panneau **Système** dans l'interface d'administration.

---

## Mettre à jour l'application

```bash
sudo ops/update.sh
```

Ce script :
1. Valide le `.env`
2. Lance un scan CVE (optionnel — peut être ignoré avec `--skip-scan`)
3. **Sauvegarde** automatiquement la base avant tout
4. Reconstruit et redéploie les conteneurs
5. Vérifie que l'app répond après déploiement
6. **Rollback automatique** si elle ne répond pas au bout de 5 min

> **En mode HA (3 nœuds)**, ne pas utiliser `update.sh` : son contrôle passe par
> le HAProxy local, qui peut répondre grâce à un autre nœud même si celui-ci est
> en échec. Suivre `DEPLOYMENT.md`, « Mise à jour d'un cluster » : un nœud à la
> fois, les réplicas d'abord, le leader en dernier.

---

## Sauvegardes

### Lancer une sauvegarde manuelle

```bash
ops/backup.sh
# Les sauvegardes sont dans ./backups/ — rétention 30 jours par défaut
```

### Planifier la sauvegarde automatique (quotidienne à 2h du matin)

```bash
sudo ops/install-cron.sh
# Logs : ./backups/backup-cron.log
```

### Restaurer depuis une sauvegarde

```bash
ops/restore.sh backups/backup_dashboard_YYYYMMDD_HHMMSS.sql.gz
```

> Le script fait une sauvegarde de sécurité avant de restaurer et demande
> une confirmation explicite (`yes`).

> **Note technique** — `ops/backup.sh` n'utilise pas le fichier `.env` pour
> se connecter à la base. Il utilise directement les valeurs par défaut
> `DB=dashboard` et `PGUSER=postgres`. Raison : un `exit` ou une commande
> échouant dans `.env` sous `set -eu` tue le shell parent en silence, ce qui
> rendait le script muet dès le démarrage.

---

## Sécurité — CVE et mises à jour de dépendances

### Scanner les vulnérabilités (images Docker + dépendances npm)

```bash
ops/scan.sh
# Sortie : liste priorisée CVE HIGH/CRITICAL pour exactement ce qui est déployé
```

Le scan utilise **Trivy** (installé automatiquement si absent) et `npm audit`.
Il remplace le mapping manuel « vérifier les CVE à la main ».

### Que faire en cas de vulnérabilité HIGH/CRITICAL ?

> ⚠ **Vérifiez la compatibilité et testez le build avant toute mise à jour.** Une
> version plus récente d'un paquet ou d'une image peut casser l'application, en
> particulier lors d'un changement de version majeure. Sauvegardez d'abord
> (`ops/backup.sh`).

- **Dépendance npm** (backend ou frontend) : `npm update <paquet>` dans le
  répertoire concerné, puis `ops/update.sh`.
- **Image Docker** : bumper le tag + le digest dans `Dockerfile` ou
  `docker-compose.yml` (chercher `@sha256:`), puis `ops/update.sh`.
- Consulter https://nvd.nist.gov/vuln pour les détails de la CVE.

> Si tu as mis le repo sur GitHub/GitLab : **Dependabot** (`.github/dependabot.yml`)
> ouvre automatiquement des PRs de mise à jour des dépendances. La CI vérifie
> que ça ne casse rien avant de fusionner.

---

## Vérification de santé rapide

```bash
# Tests de fumée (healthz, readyz, page login, auth API)
ops/smoke.sh

# Ou directement avec curl :
curl http://<IP>/healthz
curl http://<IP>/readyz
```

---

## Consulter les journaux

```bash
# Tous les conteneurs
sudo docker compose logs -f

# Un seul service
sudo docker compose logs -f app
sudo docker compose logs -f patroni
sudo docker compose logs -f haproxy
sudo docker compose logs -f etcd
```

---

## Urgences

### L'app répond 503 Service Unavailable

```bash
sudo docker compose ps              # voir quel conteneur est KO
sudo docker compose logs haproxy    # HAProxy a-t-il un backend sain ?
sudo docker compose logs app        # l'app a-t-elle démarré ?
```

### La base de données n'est plus accessible

```bash
sudo docker compose logs patroni
# Vérifier qui est le primary :
for ip in <IP1> <IP2> <IP3>; do
  echo -n "$ip: "; curl -s http://$ip:8008/primary -o /dev/null -w "%{http_code}\n"
done
```

### Plus d'espace disque

```bash
df -h
sudo docker system prune            # nettoie les images/volumes inutilisés
sudo docker volume ls               # voir les volumes
```

### Réinitialiser entièrement (perte de données !)

```bash
sudo docker compose down -v         # supprime conteneurs ET volumes
sudo docker compose up -d --build
```

> Restaurer ensuite depuis une sauvegarde : `ops/restore.sh <fichier.sql.gz>`

### Un script `ops/` ne produit aucun output en CLI

Symptôme : `ops/backup.sh` ou `ops/scan.sh` se lance et revient au prompt
sans afficher quoi que ce soit.

Cause typique : un fichier sourcé (`.env`) contient un `exit` ou une commande
qui échoue ; avec `set -eu`, le shell parent est tué avant le premier `echo`.

Diagnostic :
```bash
sh -x ops/backup.sh 2>&1 | head -40
# La trace s'arrête à la dernière ligne exécutée avant la mort du script
```

Solution : la version actuelle de `backup.sh` ne charge plus `.env` —
si le problème réapparaît après une mise à jour manuelle du script, vérifier
qu'aucun `source .env` ou `. .env` sans `|| true` n'a été réintroduit.

### Login : « Unexpected token 'T', Too many requests is not valid JSON »

Symptôme : après plusieurs tentatives de connexion, la page affiche
`Unexpected token 'T', Too many r… is not valid JSON`.

Cause : le limiteur de débit a atteint sa limite (10 tentatives / 15 min) et
renvoyait un corps texte brut `Too many requests` au lieu de JSON.

Résolution immédiate (réinitialise tous les compteurs de tentatives) :
```bash
sudo docker compose exec patroni psql -U postgres -d dashboard \
  -c "DELETE FROM rate_limit_hits;"
```

> La version actuelle renvoie un JSON `{"error":"..."}` sur les 429, et
> le formulaire de login affiche un message lisible. Ce contournement manuel
> reste utile si les compteurs ne se réinitialisent pas après l'expiration
> de la fenêtre de 15 min.

### Panneau Système : marqueur de scan ou de sauvegarde absent

Symptôme : le panneau Système affiche « Aucune sauvegarde enregistrée » ou
« Aucun scan CVE enregistré » alors que les scripts ont été exécutés.

Causes possibles :
- Le script a quitté en silence avant la section « Marqueur » (voir ci-dessus).
- L'INSERT a échoué car le nœud courant est un **réplica** (lecture seule) —
  relancer le script depuis le nœud **primary** Patroni.
- La table `settings` n'existe pas (migration non appliquée) :
  ```bash
  sudo docker compose exec patroni psql -U postgres -d dashboard \
    -c "SELECT key, value FROM settings;"
  ```

---

## Mise à niveau etcd 3.5 → 3.6

À faire une seule fois, sur une installation qui tourne en 3.5 (**3.5.32 au
minimum**, exigence d'etcd). Une fois **tous** les membres en 3.6, revenir en
arrière impose de restaurer la copie faite avant la mise à niveau.

### Standalone (1 nœud)

Prévoir une courte interruption : sans etcd, Patroni passe la base en lecture
seule.

```bash
sh ops/backup.sh
sudo docker compose pull etcd

# Copie à froid des données etcd
sudo docker compose stop etcd
sudo docker run --rm --volumes-from "$(sudo docker compose ps -aq etcd)" \
  -v "$PWD/backups:/b" alpine:3 tar czf /b/etcd-pre-3.6.tar.gz -C /etcd-data .

sudo docker compose up -d etcd
sudo docker compose exec -T etcd etcdctl endpoint status -w table
sudo docker compose up -d --build
sh ops/smoke.sh http://localhost
```

**Retour arrière** : remettre l'ancienne ligne `image:` d'etcd dans
`docker-compose.yml`, puis :

```bash
sudo docker compose stop etcd
sudo docker run --rm --volumes-from "$(sudo docker compose ps -aq etcd)" \
  -v "$PWD/backups:/b" alpine:3 \
  sh -c 'test -s /b/etcd-pre-3.6.tar.gz && rm -rf /etcd-data/* && tar xzf /b/etcd-pre-3.6.tar.gz -C /etcd-data'
sudo docker compose up -d etcd
```

### Haute disponibilité (3 nœuds)

1. Vérifier que les 3 membres sont sains.
2. Sauvegarder un instantané sur le leader :
   `etcdctl snapshot save /etcd-data/pre-3.6.db`, puis le copier hors du
   conteneur avec `docker compose cp`.
3. **Un nœud à la fois** : `sudo docker compose up -d etcd`, puis attendre que
   les 3 membres soient sains avant de passer au suivant.

Tant qu'un membre reste en 3.5, le cluster fonctionne en 3.5 et le retour à
l'ancienne image reste possible.

---

## Référence des scripts `ops/`

Tous les scripts se lancent depuis le répertoire racine du projet
(là où se trouve `docker-compose.yml`). Ils produisent une sortie colorée
avec ✅ / ✘ et retournent 0 (OK) ou 1 (erreur).

---

### `ops/doctor.sh` — Diagnostic complet

**Quand l'utiliser :** première chose à faire face à un problème inconnu.

```bash
ops/doctor.sh
```

Vérifie dans l'ordre :
1. Pré-requis système (Docker, Docker Compose v2)
2. Validité du `.env` (appelle `check-env.sh`)
3. État de chaque conteneur (`etcd`, `patroni`, `haproxy`, `app`)
4. Cluster etcd : endpoint sain, nombre de membres
5. Cluster Patroni : présence d'un Leader, réplicas
6. Base `dashboard` présente
7. Endpoints `/healthz` et `/readyz` de l'app
8. Espace disque (alerte à 75 %, critique à 90 %)
9. Validité du certificat TLS (alerte < 30 jours, critique < 14 jours)
10. Date de la dernière sauvegarde enregistrée

Affiche un encadré de synthèse (`N erreur(s) · N avertissement(s)`) à la fin.
Retourne 1 si au moins une erreur est détectée.

---

### `ops/check-env.sh` — Validation du fichier `.env`

**Quand l'utiliser :** avant le premier `docker compose up`, ou après toute
modification du `.env`.

```bash
ops/check-env.sh          # vérifie .env dans le répertoire courant
ops/check-env.sh /chemin/.env   # vérifie un fichier spécifique
```

Contrôles effectués :
- Lignes malformées (ni commentaire `#` ni format `CLEF=valeur`)
- Clés dupliquées
- Valeurs placeholder non remplacées (`CHANGE_ME`, `your-secret`…)
- `SESSION_SECRET` et `APP_SECRET_KEY` : présents, ≥ 32 chars, différents l'un de l'autre
- `ADMIN_BOOTSTRAP_EMAIL` : format email valide
- `NODE_IP`, `NODE_NAME`, `ETCD_INITIAL_CLUSTER`, `PATRONI_ETCD3_HOSTS` : présents
- Mots de passe Postgres : présents, ≥ 12 chars

Retourne 0 même avec des avertissements, 1 s'il y a des erreurs bloquantes.

---

### `ops/backup.sh` — Sauvegarde de la base de données

**Quand l'utiliser :** manuellement avant une opération risquée, ou planifié
via `install-cron.sh`.

```bash
ops/backup.sh                        # dump dans ./backups/, rétention 30 jours
ops/backup.sh /mnt/nas/backups 60    # destination et rétention personnalisées
```

Ce que fait le script :
1. Vérifie que le conteneur `patroni` est joignable
2. Crée le répertoire de destination si absent
3. Exécute `pg_dump` via `docker compose exec`, compresse en `.sql.gz`
4. Supprime les sauvegardes plus vieilles que la rétention configurée
5. Écrit la date en base (`settings.last_backup_at`) → affiché dans le panneau Système

Format du fichier produit : `backup_dashboard_YYYYMMDD_HHMMSS.sql.gz`

> **Note :** le script utilise directement `DB=dashboard` et `PGUSER=postgres`
> sans charger `.env`. Raison : en `sh`, `. .env` cherche le fichier dans le
> `PATH` et non dans le dossier courant, ce qui arrête le script en silence.

---

### `ops/restore.sh` — Restauration depuis une sauvegarde

**Quand l'utiliser :** après une perte de données ou pour rapatrier un dump
sur un autre nœud.

```bash
ops/restore.sh backups/backup_dashboard_20261128_020000.sql.gz
```

> ⚠ **Opération destructive** — écrase toutes les données actuelles de la base.

Déroulement :
1. Affiche un encadré rouge d'avertissement avec le nom du dump
2. Demande la confirmation explicite `yes` (tout autre saisie annule)
3. Fait une sauvegarde de sécurité dans `backups/pre-restore/`
4. Arrête le conteneur `app` pour libérer les connexions
5. Drop et recrée la base `dashboard`
6. Restaure le dump via `psql`
7. Redémarre le conteneur `app`
8. Vérifie que `/readyz` répond 200

---

### `ops/scan.sh` — Scan CVE

**Quand l'utiliser :** avant une mise en production, ou périodiquement pour
surveiller l'apparition de nouvelles CVE.

```bash
ops/scan.sh                 # scan + rapport, retourne 0 même si CVE trouvées
ops/scan.sh --fail-on-high  # retourne 1 si HIGH/CRITICAL (utilisé par update.sh)
# Dans les deux cas : retourne 2 si le scan est incomplet
```

Ce que fait le script :
1. Installe **Trivy** s'il est absent (script officiel, dans `/usr/local/bin` si
   accessible en écriture, sinon `~/.local/bin`)
2. Scanne les 4 images Docker déployées (`crispy-portal`, `crispy-portal-patroni`,
   `haproxy`, `etcd`) : références lues dans `docker-compose.yml`, exportées par
   `sudo docker save`, puis analysées par `trivy image --severity HIGH,CRITICAL`
3. Exécute `npm audit --omit=dev` sur `backend/` et `frontend/`
4. Affiche pour chaque cible : nombre de CRITICAL/HIGH et les paquets concernés
5. Écrit en base `settings.last_scan_at` et `settings.last_scan_result`
   (JSON : totaux, compteurs `nofix_critical` / `nofix_high` et détail par
   composant) → affiché dans le panneau Système avec badges rouges si des
   vulnérabilités existent. Les failles **sans correctif publié** apparaissent
   dans un encadré orange, avec les composants et les paquets concernés. Le
   tableau « Détail des vulnérabilités » donne chaque identifiant (CVE ou
   GHSA), le composant, le paquet, la version affectée et la version corrigée

> **Scan incomplet** (Trivy indisponible, image inaccessible, échec de
> `npm audit`) : le script le signale, retourne 2 et n'enregistre rien en base.
> Un scan incomplet ne signifie pas « aucune vulnérabilité ».

En cas de CVE HIGH/CRITICAL sur une dépendance npm :

> ⚠ **Vérifiez la compatibilité et testez le build avant toute mise à jour.** Une
> version plus récente d'un paquet ou d'une image peut casser l'application, en
> particulier lors d'un changement de version majeure. Sauvegardez d'abord
> (`ops/backup.sh`).

```bash
cd backend && npm update <paquet>
sudo docker compose build app       # vérifier le build avant de déployer
```

---

### `ops/update.sh` — Mise à jour sûre avec rollback automatique

**Quand l'utiliser :** pour déployer une nouvelle version ou mettre à jour
les images de base.

```bash
ops/update.sh               # pipeline complet avec confirmation interactive
ops/update.sh --skip-scan   # ignore le scan CVE (plus rapide)
ops/update.sh --yes         # non-interactif (CI/CD), continue même si CVE
```

Pipeline exécuté :
1. **Validation `.env`** via `check-env.sh` — arrêt si erreur
2. **Scan CVE** via `scan.sh --fail-on-high` — demande confirmation si HIGH/CRITICAL
3. **Sauvegarde** dans `backups/pre-update/` — arrêt si la sauvegarde échoue
4. **Tag de rollback** : l'image actuelle est taguée `crispy-portal:rollback`
5. **Build et déploiement** : `docker compose up -d --build`
6. **Healthcheck** : attend `/readyz` → 200 pendant 5 min (60 tentatives × 5 s)
   - Si OK : tests de fumée (`smoke.sh`), suppression du tag rollback
   - Si KO : **rollback automatique** vers `crispy-portal:rollback`, puis vérification

> **En mode HA**, suivre plutôt `DEPLOYMENT.md`, « Mise à jour d'un cluster ».

---

### `ops/smoke.sh` — Tests de fumée

**Quand l'utiliser :** pour vérifier rapidement qu'un stack fraîchement
démarré répond correctement. Appelé automatiquement par `update.sh`.

```bash
ops/smoke.sh                        # teste http://localhost
ops/smoke.sh http://10.0.1.12       # teste un hôte spécifique
```

Tests effectués :
- `/healthz` → 200
- `/readyz` → 200 (confirme que la base est joignable)
- `/version` → 200
- `/` → HTML servi (page de login)
- `/api/apps` sans authentification → 401

Retourne 0 si tous les tests passent, 1 sinon.

---

### `ops/install.sh` — Assistant d'installation

```bash
ops/install.sh init               # nœud 1 : questions, secrets, .env (+ cluster.env)
ops/install.sh join cluster.env   # nœuds 2 et 3 : crée leur .env
ops/install.sh check              # contrôle avant démarrage
ops/install.sh start              # démarre et suit la mise en route
ops/install.sh status             # état de chaque nœud
ops/install.sh vip [--print-only] # IP virtuelle (keepalived), après confirmation
```

`check` vérifie le `.env`, Docker, les ports, la joignabilité des autres nœuds,
l'IP virtuelle, l'espace disque et signale les données d'une installation
précédente. Il ne supprime ni n'arrête rien. Détails : `DEPLOYMENT.md`.

---

### `ops/install-cron.sh` — Planification de la sauvegarde automatique

**Quand l'utiliser :** une seule fois, après l'installation, pour automatiser
les sauvegardes quotidiennes.

```bash
sudo ops/install-cron.sh         # sauvegarde à 02h00 chaque nuit
sudo ops/install-cron.sh 03 30   # sauvegarde à 03h30
```

Installe une entrée dans le crontab de **root** (pas de dépendance au groupe
docker pour l'exécution cron). Les logs sont dans `backups/backup-cron.log`.

```bash
crontab -l | grep backup          # vérifier l'entrée installée
crontab -l | grep -v 'ops/backup.sh' | crontab -   # désinstaller
```

---

## Références

| Besoin | Fichier |
|--------|---------|
| Installation / déploiement | `DEPLOYMENT.md` |
| Configuration SSO, vignettes, apparence | `ADMINISTRATION.md` |
| Diagnostic interactif | `ops/doctor.sh` |
| Mise à jour sûre | `ops/update.sh` |
| Scan CVE | `ops/scan.sh` |
| Sauvegarde / restauration | `ops/backup.sh` · `ops/restore.sh` |
| Validation `.env` | `ops/check-env.sh` |
