# Guide de déploiement — Crispy Portal

Ce guide couvre l'installation et l'exploitation serveur.
Pour la configuration via l'interface (SSO, vignettes, apparence…), voir `ADMINISTRATION.md`.
Pour le diagnostic, les sauvegardes et les mises à jour au quotidien, voir `OPERATIONS.md`.

---

## Comment ça marche (à lire en premier)

Il n'y a **qu'un seul** fichier `docker-compose.yml`. Son comportement est piloté
entièrement par le fichier `.env`. La commande de démarrage est **toujours la même** :

```bash
sudo docker compose up -d --build
```

Le compose démarre 4 conteneurs sur chaque machine :

| Conteneur | Rôle | Image | Port d'accès |
|-----------|------|-------|--------------|
| `haproxy` | Point d'entrée unique (web + routage base) | `haproxy:3.2-alpine` | **80** ← vous vous connectez ici |
| `app`     | L'application (Node + interface React) | construite localement | 3000 (interne) |
| `patroni` | PostgreSQL 16 managé en haute dispo | construite localement (base `postgres:16`) | 5432 (interne) |
| `etcd`    | Coordination du cluster (élection du primary) | `quay.io/coreos/etcd` (officielle) | 2379 (interne) |

> **Note — image etcd.** On utilise l'image **officielle** `quay.io/coreos/etcd`
> (et non Bitnami, dont les tags gratuits ont été retirés en 2025). Elle est
> *distroless* : pas de shell ni de `curl` à l'intérieur. Pour l'interroger,
> passer par `etcdctl` (voir le runbook, §6).

> **Note — pourquoi HAProxy même en standalone ?**
> Pour que le passage standalone → HA ne change **rien** à la configuration de
> l'app : elle parle toujours à `haproxy`, qui route vers la bonne base de données.
> Un seul schéma, deux tailles.

Deux modes, choisis uniquement par le `.env` :

| Mode | Condition dans `.env` | Pour quoi |
|------|-----------------------|-----------|
| **Standalone** (1 nœud) | `NODE2_IP` / `NODE3_IP` absents | Dev, test, petit site |
| **HA** (3 nœuds) | `NODE2_IP` + `NODE3_IP` renseignés | Production, tolérance de panne |

> **Note — transfert vers les VM.**
> Les VM sont sur un réseau séparé. Le projet se transfère via l'archive
> `crispy-portal-X.Y.Z.tar.gz`, où `X.Y.Z` est le numéro de version (pas de
> git). Sur chaque VM :
> ```bash
> tar xzf crispy-portal-X.Y.Z.tar.gz
> cd crispy
> ```

---

## 1. Déploiement standalone (1 nœud)

Le plus simple — à faire en premier pour valider l'installation.

### 1.1 Prérequis

```bash
# Docker + Docker Compose v2
curl -fsSL https://get.docker.com | sh
```

> **Note — sécurité.** On n'ajoute **pas** l'utilisateur au groupe `docker` :
> en faire partie équivaut à un accès root sur la machine. Les commandes Docker
> sont donc préfixées par `sudo` dans tout ce guide.

### 1.2 Installation (assistant, recommandé)

```bash
sh ops/install.sh init     # répondre « 1 » au nombre de nœuds
sh ops/install.sh start    # contrôle, démarre puis suit la mise en route
```

`init` génère les secrets et les mots de passe, et écrit le `.env`. Les commandes
Docker demandent une confirmation avant d'utiliser `sudo`.

L'application est ensuite accessible sur **`http://<IP-de-la-VM>`** (port 80).

**Installation manuelle** (sans l'assistant) : `cp .env.example .env`, remplir les
variables (section 1.3), `sh ops/check-env.sh .env`, puis
`sudo docker compose up -d --build`.

### 1.3 Variables `.env` à renseigner

**Application** — obligatoires dans tous les modes :

| Variable | Rôle |
|----------|------|
| `SESSION_SECRET` | Signature des cookies de session (≥ 32 caractères aléatoires) |
| `APP_SECRET_KEY` | Chiffrement AES-256 des secrets en base et des exports |
| `ADMIN_BOOTSTRAP_EMAIL` | Email du compte admin de secours (avant SSO) |
| `ADMIN_BOOTSTRAP_PASSWORD` | Mot de passe bootstrap (à retirer après config SSO) |
| `NODE_ENV=production` | Active les contrôles de sécurité stricts |
| `SECURE_COOKIES` | `false` en HTTP, `true` dès que l'accès est en HTTPS |
| `APP_BASE_URL` | URL publique, nécessaire pour les callbacks SSO |

**Base de données** — même en standalone, Patroni/etcd tournent (1 membre) :

| Variable                      | Valeur standalone                              |
| ----------------------------- | ---------------------------------------------- |
| `NODE_NAME`                   | `pg-node1`                                     |
| `NODE_IP`                     | IP de la VM (visible via `ip a`)               |
| `NODE1_IP`                    | la même IP que `NODE_IP`                       |
| `POSTGRES_PASSWORD`           | un mot de passe au choix                       |
| `POSTGRES_REPL_PASSWORD`      | un mot de passe au choix                       |
| `POSTGRES_SUPERUSER_PASSWORD` | un mot de passe au choix                       |
| `ETCD_INITIAL_CLUSTER`        | `pg-node1=http://<IP>:2380` *(1 seule entrée)* |
| `PATRONI_ETCD3_HOSTS`         | `<IP>:2379` *(1 seul hôte)*                    |

> **Note.** Laisser `NODE2_IP` et `NODE3_IP` **vides/commentés** suffit à rester
> en standalone : l'entrypoint HAProxy retire automatiquement les backends absents.

> **Attention — ne jamais changer après la mise en production :**
> `SESSION_SECRET` (déconnecte tout le monde) et surtout `APP_SECRET_KEY`
> (rend illisibles les exports de config et les secrets SSO déjà chiffrés).

Générer des secrets robustes :

```bash
openssl rand -hex 32   # une valeur pour SESSION_SECRET, une autre pour APP_SECRET_KEY
```

> ⚠ **En cas d'échec du déploiement**, effacez les données avant de relancer :
> voir « En cas d'échec d'un premier déploiement » (section 2).

### 1.4 Première connexion

1. Ouvrir `http://<IP-de-la-VM>`
2. Cliquer **« Configuration initiale (admin local) »**
3. Se connecter avec `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD`
4. Configurer le SSO (onglet **Authentification** — voir `ADMINISTRATION.md`)
5. Une fois le SSO opérationnel : retirer `ADMIN_BOOTSTRAP_PASSWORD` du `.env`
   puis `sudo docker compose up -d` pour recharger

---

## 2. Déploiement HA — 3 nœuds (production)

### 2.1 Architecture

```
                   ┌─────────────────────────────────┐
                   │   VIP : 192.168.1.10 (keepalived) │  ← point d'entrée unique
                   └────────────────┬────────────────┘
                                    │ :80
                   ┌────────────────▼────────────────┐
                   │   HAProxy du nœud actuellement    │
                   │   porteur de la VIP               │
                   └───┬──────────────┬───────────────┘
                       │              │        (répartit sur les 3 app)
        ┌──────────────▼──┐   ┌───────▼─────────┐   ┌─────────────────┐
        │  Node1           │   │  Node2           │   │  Node3          │
        │  192.168.1.11    │   │  192.168.1.12    │   │  192.168.1.13   │
        │  app             │   │  app             │   │  app            │
        │  Patroni replica │   │  Patroni PRIMARY │   │  Patroni replica│
        │  etcd            │   │  etcd (leader)   │   │  etcd           │
        └──────────────────┘   └──────────────────┘   └─────────────────┘
```

**Principe :**

- `keepalived` fait flotter une IP virtuelle (**VIP**) sur un nœud sain → un seul
  point d'entrée web, qui bascule tout seul si le nœud tombe.
- HAProxy répartit les requêtes web sur les 3 conteneurs `app` (`leastconn`,
  contrôle de santé sur `/healthz`).
- L'app écrit toujours sur `haproxy:5432`, qui route **uniquement vers le primary**
  Patroni (détecté via l'API REST `/primary` : 200 = primary, 503 = replica).
- Patroni gère la réplication streaming et réélit un primary via etcd (quorum 2/3).

### 2.2 Prérequis sur chaque nœud

```bash
# Docker + Docker Compose v2 (sans ajout au groupe docker — voir note §1.1)
curl -fsSL https://get.docker.com | sh

# keepalived — installé sur l'hôte (pas dans Docker)
sudo apt-get install -y keepalived curl

# Vérifier que le port 80 est libre
sudo ss -tlnp | grep ':80' || echo "port 80 libre"
```

### 2.3 Ports à ouvrir entre les 3 nœuds (firewall)

| Port | Protocole | Usage |
|------|-----------|-------|
| 80 | TCP | HAProxy — trafic web entrant (VIP) |
| 3000 | TCP | App — répartition de charge inter-nœuds |
| 5432 | TCP | PostgreSQL — réplication + contrôles HAProxy |
| 8008 | TCP | Patroni REST API — contrôles de santé HAProxy |
| 2379, 2380 | TCP | etcd — client / peer |
| 112 | VRRP | keepalived (annonces de la VIP) |

### 2.4 Créer la configuration (assistant)

Extraire l'archive sur les 3 nœuds (`cd crispy`).

**Sur le nœud 1 :**

```bash
sh ops/install.sh init     # répondre « 3 » au nombre de nœuds
scp cluster.env <utilisateur>@<IP2>:<chemin>/crispy/
scp cluster.env <utilisateur>@<IP3>:<chemin>/crispy/
```

L'assistant demande une seule fois les noms, les adresses, le compte
administrateur et le point d'entrée (IP virtuelle ou répartiteur externe). Il
génère les secrets et construit les listes etcd.

**Sur les nœuds 2 et 3 :**

```bash
sh ops/install.sh join cluster.env   # reconnaît le nœud à son adresse
```

> 🔒 `cluster.env` contient tous les secrets : transférez-le par un canal sûr, puis
> **supprimez-le sur les 3 nœuds**. Chaque `.env` suffit ensuite.

**Configuration manuelle** : seules `NODE_NAME`, `NODE_IP`, `VRRP_PRIORITY`
(101, 100, 99) et `VRRP_INTERFACE` changent d'un nœud à l'autre. Toutes les autres
variables sont **identiques sur les 3 nœuds** (voir `.env.example`). Contrôler
avec `sh ops/check-env.sh .env`.

### 2.5 Démarrer le cluster

> **Passage d'une installation standalone au cluster.** Le nœud existant garde un
> etcd à un seul membre, et `ETCD_INITIAL_CLUSTER` est ignoré sur des données
> existantes. S'il n'y a rien à conserver, effacez les volumes du nœud avant de
> démarrer : `sudo docker compose down -v` (**efface la base** ; exportez d'abord
> la configuration depuis le webui si besoin).

```bash
# Sur chaque nœud, dans n'importe quel ordre
sh ops/install.sh start
```

Les nœuds peuvent être démarrés **à n'importe quel moment** : chaque service
attend de lui-même les autres. Le cluster se forme dès que 2 nœuds sur 3 sont
joignables (quorum) ; le 3ᵉ le rejoint ensuite.

`start` contrôle le nœud (ports, `.env`, réseau, données restantes), le démarre
puis affiche ce qui manque pour chaque nœud. `Ctrl-C` n'arrête pas la stack ;
`sh ops/install.sh status` redonne l'état à tout moment.

Ce qui se passe tout seul :

1. `etcd` démarre et attend ses pairs → cluster formé au quorum (2/3)
2. `patroni` attend etcd, initialise Postgres sur un nœud et élit un primary
3. Les autres nœuds se synchronisent par réplication streaming
4. `haproxy` route la base vers le primary et répartit le web sur les app
5. `app` attend la base (message `waiting_for_database`), puis démarre

### En cas d'échec d'un premier déploiement

> ⚠ **Il est impératif d'effacer les données avant de relancer.** etcd et
> PostgreSQL conservent ce qui a été créé pendant l'essai raté : **la nouvelle
> configuration du `.env` peut alors être ignorée** (par exemple
> `ETCD_INITIAL_CLUSTER` et les mots de passe PostgreSQL).

> ⚠ **En cluster, effacez les 3 nœuds AVANT d'en relancer un seul.** Un nœud
> effacé et relancé pendant que les autres gardent leurs données est rejeté
> (`member … has already been bootstrapped`), et des nœuds peuvent se retrouver
> dans des clusters séparés, avec **chacun son propre leader**.

**Étape 1 — sur tous les nœuds** (un seul en standalone), depuis `crispy/` :

```bash
sudo docker compose down -v                 # arrêter la stack ET effacer les volumes
sudo docker volume ls | grep -E '_(etcd|pg)_data'      # ne doit plus rien afficher
```

**Étape 2 — sur tous les nœuds**, corriger puis contrôler le `.env` :

```bash
nano .env
sh ops/check-env.sh .env

# En cluster : cette empreinte doit être IDENTIQUE sur les 3 nœuds
grep -vE '^(NODE_NAME|NODE_IP|VRRP_PRIORITY|VRRP_INTERFACE)=|^[[:space:]]*(#|$)' .env | sort | sha256sum
```

**Étape 3** — quand les étapes 1 et 2 sont terminées partout, relancer les nœuds
(dans n'importe quel ordre) :

```bash
sudo docker compose up -d --build
```

**Étape 4** — vérifier qu'il n'existe qu'un seul cluster :

```bash
sudo docker compose exec etcd etcdctl endpoint status --cluster -w table  # 3 lignes, 1 leader
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list      # 1 Leader + 2 Replica
```

> 🛑 **Uniquement pour une installation qui ne contient encore aucune donnée.**
> `down -v` **supprime définitivement la base** (vignettes, configuration SSO,
> logos, audit). Ne l'utilisez jamais pour dépanner un cluster déjà en service :
> dans ce cas, sauvegardez (`ops/backup.sh`) et suivez la section « Dépannage ».

### 2.6 Vérifier le cluster

```bash
# État des conteneurs
sudo docker compose ps

# Cluster Patroni — doit afficher 1 Leader + 2 Replica
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list

# L'application répond
curl http://<NODE_IP>/healthz
```

L'onglet **Système** du webui affiche aussi l'état du cluster : mode, leader,
quorum etcd, et l'état de l'application, d'etcd et de la base sur chaque nœud.
L'IP virtuelle keepalived n'y est pas vérifiée.

### 2.7 IP virtuelle (keepalived)

Deux possibilités :

- **Répartiteur de charge externe** (NSX-T, F5…) : il répartit sur le port 80 des
  3 nœuds, contrôle `/healthz`, et **rien n'est installé sur les nœuds**.
- **keepalived sur les nœuds**, configuré par l'assistant, sur chacun des 3 :

```bash
sh ops/install.sh vip              # affiche la configuration et demande confirmation
sh ops/install.sh vip --print-only # n'exécute rien : méthode manuelle
```

Après confirmation seulement, avec `sudo`, l'assistant installe `keepalived` et
`curl` si besoin, crée le compte sans privilège `keepalived_script`, écrit
`/etc/keepalived/keepalived.conf` (l'ancien est conservé), contrôle la syntaxe
puis redémarre le service. keepalived fonctionne en dehors de Docker ; le produit
n'a **aucun conteneur à droits élevés pour l'IP virtuelle**.

> **`keepalived -t` affiche seulement `Terminated`** : défaut de certaines versions
> (2.2.7 de Debian 12 par exemple) quand le script de contrôle tourne sous un compte
> sans privilège. L'assistant contrôle donc une copie où ce script est attribué à
> `root` (rien n'est exécuté) ; la configuration installée conserve
> `keepalived_script`. Après une installation manuelle, vérifiez avec
> `systemctl status keepalived`.

Variables utilisées : `VIP_IP`, `VIP_PREFIX` (24 par défaut), `VRRP_ROUTER_ID`
(51 par défaut), `VRRP_AUTH_PASS` (8 caractères, identique sur les 3 nœuds),
`VRRP_PRIORITY`, `VRRP_INTERFACE`.

> **Cluster configuré avant l'assistant** : ajoutez `VRRP_AUTH_PASS` (une seule
> valeur, `openssl rand -hex 4`) au `.env` des 3 nœuds, puis lancez `vip` sur les
> **trois** à la suite. La nouvelle configuration échange en unicast : tant que
> les nœuds n'ont pas la même, plusieurs peuvent porter l'IP.

```bash
# Un seul nœud doit porter la VIP
ip -br a show <interface>
```

> #### ⚠️ VCD / NSX-T — autoriser la VIP
> NSX-T bloque par défaut les IP non déclarées (anti-usurpation). Sur **chaque VM** :
> 1. NSX-T Manager → **Networking** → **Segments** → port de la VM → **Edit**
> 2. **Address Bindings** → **+ Add** → saisir `<VIP_IP>/32`
> 3. Répéter sur les 3 VM (chacune doit pouvoir porter la VIP)
>
> Sans cela, la VIP ne répondra pas, même si keepalived la pose correctement.

---

## 3. TLS (HTTPS)

| Mode | Quand l'utiliser | Comment |
|------|------------------|---------|
| **Reverse proxy** (recommandé) | Un NGINX / Traefik / F5 est déjà devant | Pointer le proxy sur `<VIP_IP>:80` (ou `<IP>:80` en standalone) et mettre `SECURE_COOKIES=true` dans tous les `.env`. Rien d'autre. |
| **TLS natif HAProxy** | Pas de reverse proxy | Voir ci-dessous |

**TLS natif :**

```bash
# Concaténer certificat + clé privée
cat certificate.crt private.key > ha/certs/dashboard.pem
chmod 600 ha/certs/dashboard.pem
```

Puis :
1. `ha/haproxy.cfg` → décommenter le bloc `frontend https-front`
2. `docker-compose.yml` → décommenter la ligne `- "443:443"` et le volume `./ha/certs`
3. `sudo docker compose up -d` pour recharger

> **Ne pas utiliser le mode `native` de l'onglet TLS avec cette stack Docker.**
> Ce mode fait écouter l'application Node en HTTPS sur le port 3000, alors que
> HAProxy et le healthcheck Docker l'interrogent en HTTP : l'application serait
> déclarée indisponible au redémarrage. De plus, les certificats envoyés par cet
> onglet (`/app/data/certs`) ne sont pas dans un volume et sont perdus à la
> recréation du conteneur. Laisser le mode `proxy` et terminer TLS dans HAProxy
> ou dans le reverse proxy. L'envoi d'un certificat dans l'onglet bascule
> automatiquement en mode `native` : à éviter également.

---

## 4. Exploitation

```bash
# Journaux (tous les services, ou un seul)
sudo docker compose logs -f
sudo docker compose logs -f app

# Mise à jour après modification du code
sudo docker compose up -d --build

# Arrêt (données conservées dans les volumes Docker)
sudo docker compose down
```

### Mise à jour d'un cluster (un nœud à la fois)

> 🛑 **Ne jamais arrêter 2 nœuds en même temps.** Avec un seul nœud restant, etcd
> perd le quorum : la base passe en lecture seule et l'application ne fonctionne
> plus. **Ne jamais utiliser `down -v`** : il efface les données du nœud.

**Ordre : les deux réplicas d'abord, le leader en dernier**, après avoir déplacé
le rôle de leader. L'ordre dépend du rôle de la base, pas de la priorité VRRP ni
de l'IP virtuelle. Prévoir une interruption des écritures de quelques secondes
lors de ce transfert.

| Étape | Où l'exécuter |
|---|---|
| 1. Relever les rôles | un nœud au choix |
| 2. Copier la nouvelle archive | **les 3 nœuds** |
| 3. Sauvegarder | **le leader** |
| 4. Mettre à jour | **réplica A**, puis contrôle |
| 5. Mettre à jour | **réplica B**, puis contrôle |
| 6. Transférer le rôle de leader | un nœud au choix |
| 7. Mettre à jour | **l'ancien leader**, puis contrôle |
| 8. Vérifier l'ensemble | un nœud au choix et le webui |

> **Pendant la mise à jour**, tant que les nœuds n'ont pas tous la même version,
> une page du webui peut s'afficher incomplète : le répartiteur mélange les
> fichiers de l'ancienne et de la nouvelle interface. Recharger la page. Pour
> contrôler un nœud précis, ouvrir `http://<NODE_IP>:3000`.

> Les commandes « depuis le dossier parent » partent du dossier qui **contient**
> `crispy/` (par exemple `/home/exploit/SSODASHBOARD/`).

#### Étape 1 — Relever les rôles *(un nœud au choix, dans `crispy/`)*

```bash
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list
```
Attendu : 1 `Leader` et 2 `Replica` `streaming`, retard nul. Sinon, ne pas
commencer. **Noter quel nœud est le leader.**

#### Étape 2 — Copier la nouvelle archive *(les 3 nœuds)*

Copier `crispy-portal-X.Y.Z.tar.gz` (version à installer) dans le dossier parent
et comparer `sha256sum` avec l'empreinte fournie. Ne pas encore l'extraire.
Conserver les archives des versions précédentes.

#### Étape 3 — Sauvegarder *(le leader, dans `crispy/`)*

```bash
sh ops/backup.sh
```
Exporter aussi la configuration depuis le webui (onglet Sauvegarde).


#### Étapes 4, 5 et 7 — Mettre à jour un nœud *(un seul à la fois)*

**a. Point de retour** — depuis le dossier parent (l'archive contient des secrets) :

```bash
(umask 077; tar czf avant-maj.tar.gz crispy)
sudo docker tag crispy-portal:latest crispy-portal:previous
sudo docker tag crispy-portal-patroni:latest crispy-portal-patroni:previous
```

**b. Déployer le nouveau code** — depuis le dossier parent (`.env` et `backups/`
sont conservés) :

```bash
tar xzf crispy-portal-X.Y.Z.tar.gz        # remplacer X.Y.Z
cd crispy
sh ops/check-env.sh .env
sudo docker compose ps
```

> 🛑 `docker compose ps` doit **lister les conteneurs en cours d'exécution**. Une
> liste vide signifie que le nom de projet Docker a changé : ne pas continuer,
> la stack démarrerait avec des volumes vides. Si le `.env` contient
> `COMPOSE_PROJECT_NAME`, cette ligne doit être conservée : les volumes de
> données portent ce nom.

**c. Construire puis redémarrer** — dans `crispy/` :

```bash
sudo docker compose build                # pendant que le nœud fonctionne encore
sudo docker compose down                 # SANS -v
sudo docker compose up -d
```

**d. Contrôler avant de passer au nœud suivant** — sur le nœud mis à jour :

```bash
sh ops/install.sh status
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list
```
Attendu : les 3 nœuds prêts, 1 Leader et 2 Replica `streaming`. Sinon, ne pas
continuer.

#### Étape 6 — Transférer le rôle de leader *(un nœud au choix)*

À faire après les deux réplicas, avant de toucher à l'ancien leader.

```bash
# Choisir un nœud déjà mis à jour (questions interactives)
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml switchover
```
Vérifier avec `list`, puis passer à l'étape 7 sur l'ancien leader.

#### Étape 8 — Vérifier l'ensemble

- `sh ops/smoke.sh http://<VIP_IP>` ;
- carte **Cluster** du webui : « Opérationnel » ;
- connexion, affichage et modification d'une vignette.

#### Retour arrière *(sur le nœud concerné)*

```bash
cd crispy && sudo docker compose down              # SANS -v
cd .. && tar xzf avant-maj.tar.gz                  # restaure l'ancien dossier
sudo docker tag crispy-portal:previous crispy-portal:latest
sudo docker tag crispy-portal-patroni:previous crispy-portal-patroni:latest
cd crispy && sudo docker compose up -d             # sans --build
```
> Si la nouvelle version a modifié le schéma de la base (message
> `migration_applied` dans les logs de l'application), revenir au code précédent
> ne suffit pas : il faut aussi restaurer la sauvegarde (section 5).

#### Cas particulier : passage à la configuration keepalived de l'assistant

Uniquement pour un cluster dont keepalived a été configuré à la main. À faire une
seule fois, **après** la mise à jour des 3 nœuds.

1. Générer une valeur (`openssl rand -hex 4`) et ajouter la même ligne
   `VRRP_AUTH_PASS=…` au `.env` des 3 nœuds.
2. Sur les **deux nœuds qui ne portent pas** l'IP virtuelle :
   `sudo systemctl stop keepalived`.
3. Sur le nœud qui la porte : `sh ops/install.sh vip` (courte coupure de l'IP).
4. Puis la même commande sur les deux autres.
5. Vérifier qu'**un seul** nœud porte l'IP : `ip -br a show <interface>`.

### Test de bascule (HA)

```bash
# Arrêter le primary (ex. node2)
sudo docker compose stop patroni               # sur node2

# Un autre nœud est promu en ~30 s
sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list

# L'app continue de répondre via la VIP
curl http://<VIP_IP>/healthz

# Remettre l'ancien primary en replica
sudo docker compose start patroni              # sur node2
```

---

## 5. Sauvegarde et restauration

**Export de configuration** (onglet Sauvegarde de l'interface) : produit un
`.json.enc` chiffré avec `APP_SECRET_KEY` (vignettes, catégories, groupes,
apparence, config SSO). La restauration exige **la même `APP_SECRET_KEY`**.
Ne contient pas le journal d'audit.

**Snapshot complet du volume PostgreSQL** (reprise après incident). PostgreSQL
doit être **arrêté** pendant la copie : copier les fichiers d'une base en
fonctionnement donne une archive potentiellement inutilisable.

- **1 nœud** : le portail est indisponible le temps de la copie.
- **3 nœuds** : lancez la procédure sur un **replica**, jamais sur le primary
  (son arrêt provoquerait une bascule). Pour l'identifier :
  `sudo docker compose exec patroni patronictl -c /tmp/patroni.yml list`

> **Vérifiez d'abord le nom du volume** avec `sudo docker volume ls`. Une
> installation ancienne dont le `.env` contient `COMPOSE_PROJECT_NAME` a des
> volumes nommés `<COMPOSE_PROJECT_NAME>_pg_data` : remplacez alors
> `crispy_pg_data` ci-dessous. Avec un nom inexistant, Docker crée un volume vide
> et l'archive ne contient aucune donnée, sans message d'erreur.

Depuis le dossier du projet :

```bash
mkdir -p backups
sudo docker compose stop -t 120 patroni      # arrêt propre de PostgreSQL
sudo docker run --rm -v crispy_pg_data:/data:ro -v "$(pwd)/backups":/backup alpine \
  tar czf /backup/pg-backup-$(date +%F).tar.gz -C /data .
sudo docker compose start patroni            # à lancer même si la copie a échoué
```

L'archive contient toute la base : protégez-la comme le fichier `.env`. Pour une
sauvegarde sans interruption, utilisez `ops/backup.sh` (voir `OPERATIONS.md`).

> **Note.** Le nom de projet Compose est fixé à `crispy`, quel que soit le nom du
> dossier : le volume s'appelle `crispy_pg_data`. Vérifiez avec
> `sudo docker volume ls`.

---

## 6. Dépannage (runbook)

**etcd ne forme pas le cluster**
```bash
ping <NODE2_IP>                     # connectivité inter-nœuds depuis node1
sudo docker compose logs etcd

# Santé d'un membre (l'image est distroless → etcdctl, pas curl)
sudo docker compose exec etcd etcdctl endpoint health
sudo docker compose exec etcd etcdctl member list   # voir les membres connus

# Volumes corrompus → réinitialiser (Patroni recréera les données)
sudo docker compose down
sudo docker volume rm crispy_etcd_data   # sur les 3 nœuds
# (ETCD_INITIAL_CLUSTER_STATE=new est la valeur par défaut)
```

**Patroni refuse de démarrer**
```bash
sudo docker compose logs patroni
curl http://<NODE_IP>:8008/health    # {"state":"running",...}
curl http://<NODE_IP>:8008/primary   # 200 = primary, 503 = replica

# Reste d'un ancien déploiement
sudo docker volume rm crispy_pg_data   # sur le nœud concerné
```

**L'app ne peut pas écrire en base**
```bash
# Identifier le primary parmi les 3 nœuds
for ip in <NODE1_IP> <NODE2_IP> <NODE3_IP>; do
  echo -n "$ip: "; curl -so /dev/null -w "%{http_code}\n" http://$ip:8008/primary
done
# Seul le primary renvoie 200
```

**HAProxy ne démarre pas (« could not resolve address »)**
```bash
sudo docker compose logs haproxy
```
HAProxy résout les noms de backend au démarrage. Le backend `app` utilise le DNS
interne Docker via la section `resolvers docker` + `init-addr none` dans
`ha/haproxy.cfg` : sans cela, HAProxy refuse de démarrer tant que le conteneur
`app` n'est pas levé. Ne pas retirer ces directives.

**La VIP ne bascule pas**
```bash
journalctl -u keepalived -f          # sur le nœud concerné
curl -sf http://localhost/healthz    # doit répondre 200
ip addr show | grep <VIP_IP>
# Si la VIP est posée mais injoignable → vérifier les Address Bindings NSX-T (§2.7)
```

**Problèmes applicatifs** (login SSO, groupes, cookies, uploads) : voir
`ADMINISTRATION.md` § Dépannage courant.
