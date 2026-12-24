# Astreinte

Jeu pédagogique pour comprendre Kubernetes avec `kubectl`. Le joueur est de garde : il tape de vraies commandes et voit le cluster réagir. Les nœuds sont des navires, les pods des conteneurs.

Les niveaux tournent dans le navigateur : aucun cluster, aucun compte, aucune donnée envoyée. Un mode facultatif, « Cluster réel », joue des missions sur un vrai cluster.

Le jeu existe en français et en anglais. Il suit la langue du navigateur, et le choix se change au menu.

*In English: a browser game to learn Kubernetes with `kubectl`. Pick "English" in the menu.*

## Les six niveaux

| Niveau | Notion | Lab associé |
|---|---|---|
| 1. Observer | `get`, `describe`, `logs` | Lab 01 |
| 2. L'état voulu | Deployment, ReplicaSet, réconciliation | Lab 02 |
| 3. Exposer | Service, labels, selector | Lab 04 |
| 4. Mettre à jour | rolling update, `rollout undo` | Lab 03 |
| 5. Diagnostiquer | `ImagePullBackOff`, `CrashLoopBackOff`, `Pending` | Lab 07 |
| 6. La tempête | panne de nœud pendant un pic de charge | Lab 07 |

Les labs sont ceux de [kubernetes-educational-software](https://github.com/ELHAMLAOUI/kubernetes-educational-software).

Un lien direct ouvre un niveau : ajouter `#etat-voulu`, `#exposer`, etc. à l'adresse.

## Les autres modes

| Mode | Adresse | Principe |
|---|---|---|
| Visite 3D du port | `#visite` | Tourner autour d'un cluster simulé et toucher ses objets, en trois vues : placement, réseau, déploiement. Sans score. |
| Garde de nuit | `#nuit` | Tenir de 22 h à 6 h (environ 6 minutes). Les pannes se rapprochent ; leur cause est expliquée une fois réglées. |
| Bac à sable | `#libre` | Cluster simulé libre, avec six pannes à provoquer soi-même. |
| Cluster réel | `#reel` | Trois missions sur un vrai cluster, en local ou par SSH. |

La visite 3D utilise le même moteur que les niveaux, et ses boutons lancent de vraies commandes `kubectl` sur le simulateur. La bibliothèque 3D (three.js, environ 150 ko compressés) ne se charge qu'à son ouverture. Sans WebGL, les explications et les gestes restent utilisables.

Les trois autres modes s'inspirent de ceux de [K8s Games](https://k8sgames.com/). Aucun code ni aucune image n'en est repris.

## Jouer sur un vrai cluster

Un navigateur ne peut pas lancer `kubectl` ni ouvrir une connexion SSH. Un petit programme, le pont, le fait sur la machine du joueur. Il faut Node.js 22.18 ou plus récent, et un cluster d'exercice (Minikube, kind, Docker Desktop…). Ne jamais utiliser un cluster de production.

```bash
npm install
npm run reel                                    # kubectl de cette machine, contexte actif
npm run reel -- --context minikube              # un autre contexte
npm run reel -- --ssh etudiant@192.168.1.20     # kubectl d'une autre machine, par SSH
npm run reel -- --help                          # toutes les options
```

Ouvrir ensuite l'adresse affichée. À la fin, « nettoyer mon cluster » supprime tout ce que le jeu a créé.

Pour SSH, la connexion par clé doit déjà fonctionner sans question : se connecter une première fois avec `ssh etudiant@192.168.1.20`. La machine distante doit avoir `kubectl` et un shell de type Unix.

Ce que le pont garantit :

- il n'écoute que sur `127.0.0.1` et exige un jeton, renouvelé à chaque lancement ;
- il n'exécute que `kubectl`, avec une liste fermée de commandes, d'options et de types d'objets (`pont/regles.ts`), sans shell local ;
- il ne modifie que l'espace de noms `astreinte`, et refuse d'y toucher si le jeu ne l'a pas créé ;
- il fige le contexte au démarrage : en changer dans un autre terminal ne détourne pas la partie.

Un étudiant peut toujours créer les pods de son choix dans cet espace de noms : le pont évite les accidents, il ne remplace pas les droits d'accès d'un cluster partagé.

## Lancer

```bash
npm install
npm run dev          # développement
npm run build        # site dans dist/, installable et utilisable hors ligne
npm run build:page   # un seul fichier HTML dans dist-page/
```

## Mettre en ligne

Dans les réglages du dépôt : choisir « GitHub Actions » comme source dans Pages, puis créer la variable Actions `PAGES` avec la valeur `oui`. Chaque mise à jour de `main` publie alors le site, si tous les tests passent. Les branches `v*` sont testées sans être publiées.

## Architecture

```
src/engine/   simulateur, sans aucune dépendance à l'écran
  cluster.ts    contrôleurs, scheduler, kubelet ; tick() avance d'une seconde simulée
  kubectl.ts    analyse et exécution des commandes
src/game/     règles : étapes, score, indices, journal, ralenti
  visite.ts     règles de la visite 3D ; state() décrit ce que la scène doit montrer
src/levels/   un fichier YAML par niveau
src/i18n.ts   langue courante ; t('français', 'english') choisit le texte
src/ui/       React
  port3d.ts     scène 3D (three.js), sans aucune règle de Kubernetes, chargée à la demande
src/levels-reels/  missions sur un vrai cluster ; « cluster » y décrit les objets créés au départ
src/reel/     lecture d'un vrai cluster et dialogue avec le pont
pont/         le pont : serveur local, règles, appels à kubectl
```

Le moteur est déterministe (hasard à graine fixe). Une partie est une suite de commandes datées, que l'on peut rejouer à l'identique.

## Score

60 points pour la résolution, 40 pour les questions de diagnostic. Une première erreur retire la moitié des points d'une question, une deuxième le reste. Un indice coûte 10 points. Les prédictions ne sont jamais notées. Au menu : trois étoiles à partir de 90 points, deux à partir de 70.

## Ajouter un niveau

Copier un fichier de `src/levels/`. Il décrit le cluster de départ et une liste d'étapes :

- `predict` : une prédiction, avec un commentaire par réponse ;
- `do` : une action, réussie quand la condition `done` est vraie ;
- `ask` : une question de diagnostic.

Les conditions disponibles sont décrites dans `src/game/level.ts`. Chaque étape `do` porte une `solution`, que les tests jouent automatiquement. `locks` refuse les réparations prématurées, qui feraient disparaître la panne à étudier. Un fichier mal écrit est refusé au démarrage, avec la raison.

Écrire ensuite sa traduction dans `src/levels/en/`, sous le même nom de fichier : seulement les textes, dans le même ordre. Une condition `saw` ne doit pas dépendre d'un texte traduit. Les tests signalent tout texte oublié et jouent la solution dans les deux langues.

Ajouter enfin le nouveau niveau au test qui en compte six (`tests/unit/levels.test.ts`).

## Tests

| Commande | Contenu |
|---|---|
| `npm test` | unitaires, propriétés aléatoires, composants, performance |
| `npm run coverage` | les mêmes, avec couverture |
| `npm run e2e` | parcours complets, clavier, accessibilité, petits écrans, hors ligne, aspect visuel |
| `npm run e2e:reel` | les missions sur un vrai cluster jetable ; `ASTREINTE_PONT` contient l'adresse affichée par le pont |
| `npm run mutation` | vérifie que les tests détectent des erreurs introduites exprès |

Pour les parcours : `npx playwright install` une fois. `ASTREINTE_ALL=1` ajoute Firefox et WebKit, que la CI teste aussi. Les images de référence correspondent au rendu de Windows, et la CI les compare donc sous Windows. Sur un autre système, ces comparaisons échouent : les ignorer avec `npm run e2e -- --grep-invert "aspect :"`. Après un changement d'aspect voulu, refaire les images sous Windows avec `npx playwright test visuel --update-snapshots`.

## Écarts avec un vrai cluster

- Les délais sont raccourcis : un nœud perdu est évincé après 6 secondes au lieu de plusieurs minutes.
- Dans la visite 3D, « Mettre un pod en panne » fait échouer sa readiness probe directement : aucune commande `kubectl` ne correspond à ce geste, ni à « Couler » un navire.
- Un pod n'a qu'un conteneur, et tout est dans l'espace de noms `default`.
- `describe pod` avec un début de nom affiche les événements ; le vrai `kubectl` ne le fait qu'avec le nom complet.
- `kubectl logs` n'affiche que quelques lignes fixes par image.
- `rollout status` répond aussitôt au lieu d'attendre la fin.
- `apply`, `edit`, les volumes et les Ingress ne sont pas pris en charge. Le jeu le dit avec le préfixe `[jeu]`.
- Les sorties ont été écrites d'après le comportement connu de `kubectl`. Elles n'ont pas été comparées automatiquement à un vrai cluster.
