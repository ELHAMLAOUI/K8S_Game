# Astreinte

Jeu pédagogique pour comprendre Kubernetes avec `kubectl`. Le joueur est de garde : il tape de vraies commandes et voit le cluster réagir. Les nœuds sont des navires, les pods des conteneurs.

Tout tourne dans le navigateur : aucun cluster, aucun compte, aucune donnée envoyée.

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

## Lancer

```bash
npm install
npm run dev          # développement
npm run build        # site dans dist/, installable et utilisable hors ligne
npm run build:page   # un seul fichier HTML dans dist-page/
```

## Mettre en ligne

Dans les réglages du dépôt : choisir « GitHub Actions » comme source dans Pages, puis créer la variable Actions `PAGES` avec la valeur `oui`. Chaque mise à jour de `main` publie alors le site, si tous les tests passent.

## Architecture

```
src/engine/   simulateur, sans aucune dépendance à l'écran
  cluster.ts    contrôleurs, scheduler, kubelet ; tick() avance d'une seconde simulée
  kubectl.ts    analyse et exécution des commandes
src/game/     règles : étapes, score, indices, journal, ralenti
src/levels/   un fichier YAML par niveau
src/ui/       React
```

Le moteur est déterministe (hasard à graine fixe). Une partie est une suite de commandes datées, que l'on peut rejouer à l'identique.

## Score

60 points pour la résolution, 40 pour les questions de diagnostic. Une première erreur retire la moitié des points d'une question, une deuxième le reste. Un indice coûte 10 points. Les prédictions ne sont jamais notées.

## Ajouter un niveau

Copier un fichier de `src/levels/`. Il décrit le cluster de départ et une liste d'étapes :

- `predict` : une prédiction, avec un commentaire par réponse ;
- `do` : une action, réussie quand la condition `done` est vraie ;
- `ask` : une question de diagnostic.

Les conditions disponibles sont décrites dans `src/game/level.ts`. Chaque étape `do` porte une `solution`, que les tests jouent automatiquement. `locks` refuse les réparations prématurées, qui feraient disparaître la panne à étudier. Un fichier mal écrit est refusé au démarrage, avec la raison.

Ajouter ensuite le nouveau niveau au test qui en compte six (`tests/unit/levels.test.ts`).

## Tests

| Commande | Contenu |
|---|---|
| `npm test` | unitaires, propriétés aléatoires, composants, performance |
| `npm run coverage` | les mêmes, avec couverture |
| `npm run e2e` | parcours complets, clavier, accessibilité, petits écrans, hors ligne, aspect visuel |
| `npm run mutation` | vérifie que les tests détectent des erreurs introduites exprès |

Pour les parcours : `npx playwright install` une fois. `ASTREINTE_ALL=1` ajoute Firefox et WebKit. Les images de référence correspondent au rendu de Windows, et la CI les compare donc sous Windows. Sur un autre système, ces comparaisons échouent : les ignorer avec `npm run e2e -- --grep-invert "aspect :"`. Après un changement d'aspect voulu, refaire les images sous Windows avec `npx playwright test visuel --update-snapshots`.

## Écarts avec un vrai cluster

- Les délais sont raccourcis : un nœud perdu est évincé après 6 secondes au lieu de plusieurs minutes.
- Un pod n'a qu'un conteneur, et tout est dans l'espace de noms `default`.
- `kubectl logs` n'affiche que quelques lignes fixes par image.
- `rollout status` répond aussitôt au lieu d'attendre la fin.
- `apply`, `edit`, les volumes et les Ingress ne sont pas pris en charge. Le jeu le dit avec le préfixe `[jeu]`.
- Les sorties ont été écrites d'après le comportement connu de `kubectl`. Elles n'ont pas été comparées automatiquement à un vrai cluster.
