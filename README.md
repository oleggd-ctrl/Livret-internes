# Livret des protocoles — Réanimation

Application web (PWA) qui regroupe les protocoles du service, pour les internes et
les médecins : consultable **hors ligne sur téléphone**, avec une **recherche plein texte**
(insensible aux accents et aux majuscules).

Site publié : `https://oleggd-ctrl.github.io/Livret-internes/`

> ⚠️ **Ce dépôt est PUBLIC.** Tout ce qui y est envoyé (y compris l'historique) est lisible
> par tout le monde. Un protocole non validé ne doit **jamais** être placé dans `contenu/`
> ni envoyé sur GitHub. Les documents Word ne doivent jamais être copiés dans ce dossier.

---

## Le principe en une phrase

On écrit chaque protocole dans un **fichier texte** (format Markdown), puis une commande
fabrique automatiquement le site à partir de ces fichiers.

```
brouillons/   protocoles en cours de rédaction  → jamais publiés (ignorés par Git)
contenu/      protocoles VALIDÉS                → publiés
docs/         le site publié, fabriqué par « npm run build » (ne pas modifier à la main)
src/          le code de l'application (apparence, recherche…)
```

## Installation (une seule fois)

1. Installer **Node.js** (version 22 ou plus) : <https://nodejs.org>
2. Pour convertir des documents Word : installer **pandoc** : <https://pandoc.org/installing.html>
3. Ouvrir un terminal dans ce dossier et taper :

   ```bash
   npm install
   ```

## Le circuit d'un protocole

### 1. Partir d'un document Word (facultatif)

```bash
npm run convertir -- "/chemin/vers/Mon protocole.docx" mon-protocole
```

Cela crée `brouillons/mon-protocole.md` et ses images dans `brouillons/images/`.
L'outil affiche la liste des images et signale celles qu'il n'a pas pu traiter.
La conversion n'est jamais parfaite : **relisez toujours le résultat à côté du Word**
(tableaux complexes, images, schémas, encadrés).

On peut aussi écrire directement un nouveau fichier `.md` dans `brouillons/`.

### 2. Rédiger et relire

Chaque fichier commence par un **en-tête** entre deux lignes `---` :

```yaml
---
id: choc-septique                 # identique au nom du fichier, minuscules et tirets
titre: Prise en charge initiale du choc septique
categorie: Hémodynamique          # regroupe les protocoles sur la page d'accueil
resume: Remplissage, vasopresseurs # facultatif : sous-titre affiché dans la liste
version: "1.0"                    # entre guillemets
statut: brouillon                 # ou : valide
valide_le: 2026-03-01             # AAAA-MM-JJ
valide_par: [Dr Martin, Dr Durand]
revoir_avant: 2027-03-01          # au-delà, un bandeau « à revoir » s'affiche
mots_cles: [sepsis, noradrénaline]
---
```

Puis le texte, en Markdown :

| On écrit | On obtient |
|---|---|
| `## Conduite à tenir` | un titre de section |
| `**important**` | **important** (gras) |
| `- élément` | une liste à puces |
| `![](images/schema.png)` | une image (placée dans `images/` à côté du fichier) |
| `\| a \| b \|` | un tableau (voir les exemples dans `contenu/`) |

`À_COMPLÉTER` marque tout ce qui reste à remplir : tant qu'il en reste un, le protocole
ne peut pas être publié.

### 3. Vérifier l'aperçu (brouillons compris)

```bash
npm run preview
```

Ouvrez l'adresse affichée (<http://localhost:8080/Livret-internes/>). Les brouillons y
apparaissent avec un bandeau rouge **« BROUILLON — NE PAS UTILISER »**. Cet aperçu reste
sur votre ordinateur. `Ctrl+C` dans le terminal pour arrêter.

### 4. Valider

Une fois le protocole validé par les référents :

1. compléter l'en-tête : `statut: valide`, `valide_le`, `valide_par`, `revoir_avant`, `version` ;
2. **déplacer** le fichier de `brouillons/` vers `contenu/`, et ses images de
   `brouillons/images/` vers `contenu/images/`.

### 5. Fabriquer le site publié

```bash
npm run build
```

La commande **refuse de construire** (avec un message expliquant quoi corriger) si un
fichier de `contenu/` :
- n'a pas `statut: valide`,
- a un champ obligatoire manquant ou mal écrit (dates, liste des validateurs…),
- contient encore `À_COMPLÉTER`,
- utilise une image absente de `contenu/images/`.

Seul `contenu/` est utilisé : les brouillons ne peuvent pas se retrouver dans `docs/`.

Pour tester exactement la version publiée (y compris le mode hors ligne) :

```bash
npm run verifier-publication
```

### 6. Publier

```bash
git status            # vérifier la liste : aucun brouillon, aucun .docx
git add contenu docs
git commit -m "Ajout du protocole …"
git push
```

GitHub Pages met le site à jour en une à deux minutes. Les téléphones qui ont installé
l'application reçoivent la nouvelle version à leur prochaine connexion (un message
« Nouvelle version du livret installée » propose de l'afficher).

## Copie autonome (un seul fichier HTML)

```bash
npm run build:fichier
```

Produit `fichier-autonome/livret-protocoles.html` : un fichier unique, avec textes et
images intégrés, lisible sans connexion et sans installation (à copier sur une clé USB,
un poste sans réseau…). La version et la date de fabrication sont affichées ; un bandeau
avertit si la copie a plus de 3 mois. Ce fichier n'est pas envoyé sur GitHub.

## Réglage GitHub Pages (une seule fois)

Dans GitHub : **Settings → Pages → Build and deployment** : *Source* = « Deploy from a
branch », *Branch* = `main`, dossier = **`/docs`**.

## En cas de problème

| Message / situation | Que faire |
|---|---|
| `npm install` : erreur `EACCES` sur `~/.npm` | lancer une fois `sudo chown -R $(id -u):$(id -g) ~/.npm` |
| `pandoc est introuvable` | installer pandoc (voir Installation) |
| « La construction est ANNULÉE » | lire la liste sous le nom du fichier, corriger, relancer |
| « Le port 8080 est occupé » | rien à faire : l'adresse indiquée utilise le port suivant |
| Une image Word n'a pas été convertie (« EMF vectoriel ») | dans Word : clic droit sur l'image → *Enregistrer en tant qu'image…* (PNG), la placer dans `brouillons/images/`, puis remplacer le paragraphe `À_COMPLÉTER` par `![](images/nom.png)` |

## Pour les développeurs

- `build.mjs` : lecture des Markdown (en-tête YAML), contrôles, conversion en HTML
  (markdown-it), `protocoles.json`, copie des images, génération de `sw.js` (liste des
  fichiers à mettre en cache, version = empreinte du contenu).
- `src/` : application sans aucune bibliothèque chargée à l'exécution.
- `outils/convertir-word.mjs` : conversion Word → Markdown (pandoc + extraction des images
  EMF bitmap, recadrage comme dans Word).
- Les chemins sont relatifs : le site fonctionne sous `/Livret-internes/`.
