# Plan de test

Stratégie de validation de Bomberman Arena (cahier des charges §4.3 et §6.3) : ce qui est testé, à
quel niveau, avec quels outils, et ce qui ne l'est pas encore.

## 1. Objectifs

- **Garantir les règles du jeu côté serveur**, seul maître de l'état (collisions, explosions,
  vies, victoire) : c'est là que se joue l'anti-triche, donc là que l'effort de test est maximal.
- **Vérifier le contrat réseau** : chaque message JSON du protocole produit la bonne réponse, et une
  trame invalide est rejetée sans faire tomber le serveur.
- **Tester le client sans serveur** : le modèle, le contrôleur et les entrées sont testés seuls,
  l'interface complète est jouable hors ligne contre un serveur simulé (`MockServer`).
- **Bloquer toute régression en CI** : un test rouge rend le pipeline rouge et empêche le merge.

## 2. Stratégie : la pyramide de tests

```mermaid
graph TB
    R["Recette manuelle<br/>2 clients réels, Docker, exécutable"]
    I["Intégration<br/>WebSocket réel : serveur ws + clients ws"]
    U["Unitaires<br/>moteur, salons, session, persistance, modèle client, entrées"]
    R --- I --- U
```

| Niveau      | Ce qui est vérifié                                 | Où                                  | Quand                |
| ----------- | -------------------------------------------------- | ----------------------------------- | -------------------- |
| Unitaire    | Une classe isolée, sans réseau ni horloge réelle   | `packages/*/test/*.test.ts`         | À chaque push (CI)   |
| Intégration | Un vrai serveur WebSocket et de vrais clients `ws` | `packages/server/test/integration/` | À chaque push (CI)   |
| Client mock | Contrôleur + modèle branchés sur le `MockServer`   | `packages/client/test/net.test.ts`  | À chaque push (CI)   |
| Packaging   | Image Docker (`GET /health`) et `.exe` généré      | Jobs `docker` et `client` de la CI  | À chaque push (CI)   |
| Recette     | Parcours joueur complet sur l'application réelle   | Checklist §6                        | Avant chaque release |

### Principes

- **Déterminisme** : le hasard passe par un générateur injecté et initialisé par une graine
  (`createRng(42)`), le temps par une horloge injectée ou les _fake timers_ de Vitest. Un test qui
  passe une fois passe toujours.
- **Isolation** : base SQLite en mémoire (`:memory:`), serveur d'intégration sur un port libre
  choisi par le système, aucun accès réseau externe.
- **Un comportement par test**, décrit en français dans le nom (« refuse de traverser un mur
  indestructible ») : la sortie de Vitest se lit comme une spécification.
- **Tout correctif de bug arrive avec son test de non-régression**, qui échoue sans le correctif.

## 3. Outils

| Outil                 | Usage                                                         |
| --------------------- | ------------------------------------------------------------- |
| Vitest                | Lanceur de tests unitaires et d'intégration (serveur, client) |
| `@vitest/coverage-v8` | Couverture de code (rapports texte et `lcov`)                 |
| `ws`                  | Clients WebSocket réels dans les tests d'intégration          |
| Fake timers de Vitest | Mèches de bombes, délais de déplacement, mort subite          |
| ESLint, Prettier      | Analyse statique et style, bloquants en CI                    |
| GitHub Actions        | Exécution de tout ce qui précède à chaque push et PR          |

## 4. Inventaire des tests automatisés

67 tests : 24 côté serveur, 43 côté client.

### Serveur (`packages/server/test`)

| Fichier                         | Tests | Scénarios couverts                                                                                                                                                                                   |
| ------------------------------- | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `round.test.ts`                 |     7 | Spawns dégagés dans les 4 coins ; déplacement et délai entre deux pas ; mur infranchissable ; pose, limite et explosion des bombes ; perte de vie et réapparition invulnérable ; mort subite         |
| `lobbyManager.test.ts`          |    10 | Salon public et privé (code) ; salon plein ; couleurs uniques ; promotion d'un nouvel hôte ; suppression du salon vide ; droits de l'hôte ; réglages bornés ; minimum de joueurs ; retour en attente |
| `gameSession.test.ts`           |     3 | Première manche immédiate ; enchaînement des manches et classement ; abandon d'un joueur                                                                                                             |
| `dropTableRepository.test.ts`   |     2 | Table de probabilités par défaut au premier démarrage ; persistance SQLite entre deux lectures                                                                                                       |
| `integration/websocket.test.ts` |     2 | `MOVE` → `POSITION_UPDATED` diffusé ; `START_GAME` par un non-hôte → `ERROR NOT_HOST`                                                                                                                |

### Client (`packages/client/test`)

| Fichier         | Tests | Scénarios couverts                                                                                                                                                                |
| --------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model.test.ts` |    13 | Bus d'événements ; identité, salon et hôte ; erreurs serveur ; reconstruction de la manche ; bombes, flammes, cubes, objets, joueurs, mort subite ; victoires et classement       |
| `net.test.ts`   |    19 | Validation des trames reçues ; transport WebSocket ; traduction des intentions en messages ; nettoyage des saisies ; mode hors ligne complet (salon, erreurs, manche, classement) |
| `input.test.ts` |    11 | Flèches, ZQSD et WASD ; répétition tant que la touche est maintenue ; une bombe par appui ; perte de focus ; préférences bornées et stockage corrompu                             |

### Matrice exigences / tests

| Exigence du MVP                                | Couverte par                                            | État          |
| ---------------------------------------------- | ------------------------------------------------------- | ------------- |
| Déplacement sur une grille, collisions serveur | `round.test.ts`, `integration/websocket.test.ts`        | Couvert       |
| Pose de bombes, explosion après la mèche       | `round.test.ts`                                         | Couvert       |
| Destruction des murs destructibles             | `model.test.ts` (affichage uniquement)                  | **À couvrir** |
| Explosions en chaîne                           | Aucun test                                              | **À couvrir** |
| Apparition et ramassage des bonus / malus      | `model.test.ts` (affichage uniquement)                  | **À couvrir** |
| Vies, invulnérabilité, élimination             | `round.test.ts`                                         | Couvert       |
| Fin de manche, fin de partie, classement       | `round.test.ts`, `gameSession.test.ts`                  | Couvert       |
| Lobby de 2 à 4 joueurs                         | `lobbyManager.test.ts`, `integration/websocket.test.ts` | Couvert       |
| Rejet des trames invalides (anti-triche)       | Aucun test direct de `validate.ts`                      | **À couvrir** |
| Interface testable hors ligne (mocking)        | `net.test.ts` (`MockTransport`)                         | Couvert       |

## 5. Couverture de code

Mesurée par `npm run coverage` (rapport publié en artefact `coverage` par la CI). Le client exclut
volontairement les couches graphiques (PixiJS, DOM, WebAudio), vérifiées par la recette.

| Périmètre             | Lignes | Branches | Commentaire                                                         |
| --------------------- | -----: | -------: | ------------------------------------------------------------------- |
| **Serveur (total)**   |   80 % |     55 % |                                                                     |
| `engine/grid.ts`      |   95 % |     83 % |                                                                     |
| `engine/Round.ts`     |   79 % |     55 % | Objets, explosions en chaîne et cubes détruits non testés           |
| `engine/drops.ts`     |    9 % |      0 % | Tirage des objets jamais exercé                                     |
| `game/GameSession.ts` |   96 % |     65 % |                                                                     |
| `lobby/*`             |   86 % |     67 % |                                                                     |
| `net/GameServer.ts`   |   68 % |     38 % | Déconnexions et erreurs de routage peu testées                      |
| `net/validate.ts`     |   54 % |     41 % | Validation des trames : surface anti-triche à renforcer en priorité |
| **Client (total)**    |   80 % |     69 % | Modèle 96 %, contrôleur 97 %, entrées 97 %                          |

**Objectifs** : 85 % des lignes et 70 % des branches côté serveur, en traitant d'abord
`validate.ts`, `drops.ts` et les règles de `Round.ts` listées « À couvrir » ci-dessus. Une fois
atteints, ces seuils seront inscrits dans `vitest.config.ts` (`coverage.thresholds`) pour que la
CI échoue si la couverture régresse.

## 6. Recette manuelle

À dérouler avant chaque tag de version, sur le serveur Docker et l'exécutable produits par la CI.
Le client se lance contre un serveur précis avec `?server=ws://hôte:port` (mode navigateur,
`npm run dev:client`) ou via les paramètres de l'application.

| #   | Étape                                                     | Résultat attendu                                                         |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | `docker compose up --build`, puis `GET /health`           | `{"status":"ok"}`                                                        |
| 2   | Lancer deux clients, saisir deux pseudos                  | Bandeau « Serveur en ligne » sur les deux                                |
| 3   | Joueur A : créer un salon public                          | A est hôte ; le salon apparaît dans la liste de B                        |
| 4   | Joueur B : rejoindre, choisir une couleur                 | A voit B ; une couleur déjà prise est refusée                            |
| 5   | A modifie vies, manches et durée                          | B voit les règles changer en direct ; B ne peut pas les modifier         |
| 6   | A lance la partie                                         | Même grille chez A et B, décompte « Prêts ? »                            |
| 7   | A se déplace                                              | B voit A bouger ; impossible de traverser un mur                         |
| 8   | A pose une bombe près d'un cube                           | Explosion après 2 s chez les deux, cube détruit, objet éventuel          |
| 9   | Un joueur ramasse un objet                                | Bandeau du joueur mis à jour (bombes, portée, vitesse)                   |
| 10  | Laisser le temps s'écouler                                | Mort subite : l'arène rétrécit                                           |
| 11  | Fin de manche puis fin de partie                          | Manche suivante automatique, puis podium et classement détaillé          |
| 12  | « Rejouer dans le salon »                                 | Retour en salle d'attente, victoires remises à zéro à la nouvelle partie |
| 13  | Fermer un client en pleine partie                         | L'autre joueur gagne ; le partant est marqué « A QUITTÉ » au classement  |
| 14  | Lancer l'exécutable `.exe` téléchargé depuis la CI        | La fenêtre « Bomberman Arena » s'ouvre                                   |
| 15  | Lancer l'interface hors ligne (`npm run dev:client:mock`) | Partie jouable contre des joueurs simulés, sans serveur                  |

## 7. Exécution

```bash
npm test                 # tous les tests (serveur puis client)
npm run coverage         # idem avec rapport de couverture (packages/*/coverage/)
npx vitest --root packages/server   # mode watch sur un package
```

## 8. Critères de validation d'une Pull Request

- Pipeline CI vert : build, ESLint, Prettier, tests, image Docker et exécutable.
- Toute nouvelle règle de jeu ou de salon est accompagnée de tests unitaires côté serveur.
- Tout nouveau message du protocole a un test d'intégration WebSocket.
- Tout correctif de bug ajoute un test qui échouait avant le correctif (exemple : remise à zéro des
  victoires du bandeau entre deux parties, `model.test.ts`).

## 9. Limites connues

- **Rendu graphique** : PixiJS et le DOM ne sont pas testés automatiquement ; ils sont couverts par
  la recette (§6).
- **Écart du serveur simulé** : le `MockServer` refuse un réglage hors bornes (`INVALID_SETTINGS`)
  alors que le vrai serveur le ramène dans les bornes. Les tests du client hors ligne ne garantissent
  donc pas un comportement identique sur ce point.
- **Pas de test de charge** : le nombre de salons simultanés supportés n'est pas mesuré.
