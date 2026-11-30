# Guide d'administration — Crispy Portal

Ce guide couvre l'usage quotidien via l'interface web. Pour l'installation et
l'exploitation serveur, voir `DEPLOYMENT.md`.

L'accès admin est réservé aux utilisateurs dont les groupes SSO intersectent les
**groupes admin** configurés, ou à l'email `ADMIN_BOOTSTRAP_EMAIL`. Le panneau
d'administration est accessible via l'icône dédiée de la barre supérieure
(route `/admin`).

---

## 1. Authentification (SSO)

Onglet **Authentification**. Choisir le mode **OIDC** ou **SAML**.

### OIDC (Keycloak, Azure AD, Okta…)

| Champ | Description |
|-------|-------------|
| Issuer | URL de base du realm (ex. `https://kc.exemple.com/realms/entreprise`). Le bouton de découverte lit automatiquement `/.well-known/openid-configuration`. |
| Client ID | Identifiant du client créé dans l'IdP. |
| Client secret | Secret du client (**chiffré au repos** en base). |
| Claim des groupes | Nom du claim contenant les groupes (défaut `groups`). |
| Scopes additionnels | Scopes en plus de `openid email profile` (ex. `groups`). |

Côté IdP, déclarer l'URL de redirection :
`https://<votre-domaine>/auth/oidc/callback`.

### SAML 2.0

| Champ | Description |
|-------|-------------|
| Entry point | URL SSO de l'IdP (destination des `AuthnRequest`). |
| Issuer (SP) | Identifiant de ce service (entityID), ex. `crispy-portal`. |
| Certificat IdP | Certificat public X.509 de l'IdP (vérification de signature). |
| Attribut des groupes | Attribut SAML portant les groupes (défaut `groups`). |
| Exiger la signature des assertions | **Coché par défaut (recommandé).** Décocher uniquement si l'IdP ne signe pas — un avertissement s'affiche alors. |

URL de callback (ACS) à déclarer côté IdP :
`https://<votre-domaine>/auth/saml/callback`.

> **Sécurité :** laissez « Exiger la signature » activé. Désactivée, les assertions
> ne sont plus vérifiées cryptographiquement. Dans ce cas, le certificat IdP peut
> être laissé vide.

### Groupes administrateurs

Liste des groupes dont les membres obtiennent les droits admin. Un utilisateur
est admin si l'un de ses groupes SSO figure dans cette liste.

> Vérifiez d'abord quels groupes votre IdP renvoie réellement : l'onglet de debug
> (ou `OIDC_DEBUG_CLAIMS=1` temporairement) affiche les claims reçus.

---

## 2. Vignettes (raccourcis)

Onglet **Vignettes**.

- **Ajouter / modifier** : nom, URL, description, logo (URL **ou** fichier
  uploadé ≤ 5 Mo), ouverture dans un nouvel onglet, catégorie.
- **Visibilité par groupe** : si aucun groupe n'est associé → visible par **tous**
  les utilisateurs authentifiés. Avec un ou plusieurs groupes → visible seulement
  par leurs membres. Le filtrage est fait **côté serveur** : une vignette interdite
  n'apparaît jamais dans la réponse réseau.
- **Réorganisation** : glisser-déposer (l'ordre est persisté).

Les administrateurs voient **toutes** les vignettes, règles de groupe ignorées.

---

## 3. Catégories

Onglet **Catégories** (ou depuis l'édition d'une vignette). Chaque catégorie a un
nom, une couleur et un ordre. Les vignettes sans catégorie sont regroupées sous
« Général ». Supprimer une catégorie ne supprime pas ses vignettes (elles
repassent en « Général »).

---

## 4. Apparence

Onglet **Apparence** — prévisualisation en direct :

- **Site** : titre, logo (≤ 5 Mo), fond (couleur unie ou image ≤ 25 Mo), couleur
  d'accent.
- **Page de connexion** : couleur et opacité du fond de la carte, couleur de
  bordure, couleur du titre, couleur et libellé du bouton SSO.
- **Vignettes / barre** : couleurs et opacités des tuiles et de la barre supérieure.

---

## 5. Sauvegarde

Onglet **Sauvegarde** :

- **Exporter** : télécharge la configuration chiffrée (`.json.enc`).
- **Importer** : remplace toute la configuration actuelle. Nécessite la même
  `APP_SECRET_KEY` pour déchiffrer les secrets SSO.

Voir `DEPLOYMENT.md`, section « Sauvegarde et restauration », pour la stratégie complète.

---

## 6. TLS

Onglet **TLS** : bascule entre mode `proxy` et `native`, upload du couple
`cert.pem` / `key.pem` (mode natif).

> **Avec le déploiement Docker, rester en mode `proxy`** et ne pas envoyer de
> certificat ici (l'envoi active le mode `native`, incompatible avec HAProxy et
> le healthcheck). Le HTTPS se configure dans HAProxy ou un reverse proxy : voir
> `DEPLOYMENT.md`, section « TLS (HTTPS) ».

---

## 7. Audit

Onglet **Audit** : 100 dernières actions administratives (qui / quoi / quand).
Les mêmes événements sont émis en JSON sur la sortie standard du conteneur et
peuvent être transférés vers un collecteur **syslog** (hôte, port, UDP/TCP).

Actions tracées : création/modification/suppression de vignettes et catégories,
mise à jour des paramètres, upload de certificat, changement de mode TLS,
export/import de configuration, connexions et déconnexions.

---

## 8. Dépannage courant

| Symptôme | Piste |
|----------|-------|
| « Accès refusé » après login SSO | L'utilisateur n'est dans aucun groupe admin. Vérifier les groupes renvoyés par l'IdP et la liste des groupes admin. |
| Les groupes ne remontent pas | Mauvais nom de claim/attribut. Activer `OIDC_DEBUG_CLAIMS=1` pour voir les claims reçus, ou vérifier le mapper côté IdP. |
| Déconnexion immédiate / boucle de login | En HTTPS, `SECURE_COOKIES` doit valoir `true` ; en HTTP, `false`. |
| Callback SSO en erreur (URL invalide) | Renseigner `APP_BASE_URL` et déclarer l'URL de callback exacte côté IdP. |
| « Fichier trop volumineux » à l'upload | Limites : logos 5 Mo, fond 25 Mo, certificats 64 Ko. |
