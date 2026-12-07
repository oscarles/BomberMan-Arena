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

142 tests : 99 côté serveur, 43 côté client.

### Serveur (`packages/server/test`)

| Fichier                          | Tests | Scénarios couverts                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `round.test.ts`                  |     7 | Spawns dégagés dans les 4 coins ; déplacement et délai entre deux pas ; mur infranchissable ; pose, limite et explosion des bombes ; perte de vie et réapparition invulnérable ; mort subite                                                                                                                                            |
| `roundRules.test.ts`             |    21 | Cubes détruits et souffle arrêté par cubes, murs et piliers ; explosions en chaîne ; bombe infranchissable ; drop et effet de chaque objet (portée, bombes, vitesse, ralentissement, bombe surprise) ; objet détruit par une explosion ; flammes persistantes ; crédit des éliminations ; fin de manche ; écrasement par la mort subite |
| `drops.test.ts`                  |    10 | Objets désactivés ; probabilité de drop ; choix selon les poids ; malus exclus ; poids négatifs ou nuls ; conformité statistique à la table par défaut sur 20 000 tirages                                                                                                                                                               |
| `validate.test.ts`               |    33 | Chaque message client bien formé accepté ; 20 trames invalides rejetées (type, pseudo, visibilité, réglages, salon, couleur, direction) ; champs non attendus supprimés (anti-triche)                                                                                                                                                   |
| `lobbyManager.test.ts`           |    12 | Salon public et privé (code) ; salon plein ; couleurs uniques ; promotion d'un nouvel hôte ; suppression du salon vide ; droits de l'hôte ; réglages bornés, places jamais sous le nombre de joueurs ; minimum de joueurs ; actions refusées en jeu ; retour en attente                                                                 |
| `gameSession.test.ts`            |     3 | Première manche immédiate ; enchaînement des manches et classement ; abandon d'un joueur                                                                                                                                                                                                                                                |
| `dropTableRepository.test.ts`    |     2 | Table de probabilités par défaut au premier démarrage ; persistance SQLite entre deux lectures                                                                                                                                                                                                                                          |
| `integration/websocket.test.ts`  |     2 | `MOVE` → `POSITION_UPDATED` diffusé ; `START_GAME` par un non-hôte → `ERROR NOT_HOST`                                                                                                                                                                                                                                                   |
| `integration/gameServer.test.ts` |     9 | Trames illisibles sans coupure ; `NOT_IN_GAME` ; salon privé caché et code d'invitation ; pseudo propagé ; promotion d'hôte à la déconnexion ; `GAME_IN_PROGRESS` ; vitesse limitée malgré un flot de `MOVE` ; bombe diffusée aux deux joueurs ; déconnexion en pleine partie jusqu'au classement                                       |

### Client (`packages/client/test`)

| Fichier         | Tests | Scénarios couverts                                                                                                                                                                |
| --------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model.test.ts` |    13 | Bus d'événements ; identité, salon et hôte ; erreurs serveur ; reconstruction de la manche ; bombes, flammes, cubes, objets, joueurs, mort subite ; victoires et classement       |
| `net.test.ts`   |    19 | Validation des trames reçues ; transport WebSocket ; traduction des intentions en messages ; nettoyage des saisies ; mode hors ligne complet (salon, erreurs, manche, classement) |
| `input.test.ts` |    11 | Flèches, ZQSD et WASD ; répétition tant que la touche est maintenue ; une bombe par appui ; perte de focus ; préférences bornées et stockage corrompu                             |

### Matrice exigences / tests

| Exigence du MVP                                | Couverte par                                                 | État    |
| ---------------------------------------------- | ------------------------------------------------------------ | ------- |
| Déplacement sur une grille, collisions serveur | `round.test.ts`, `integration/websocket.test.ts`             | Couvert |
| Pose de bombes, explosion après la mèche       | `round.test.ts`                                              | Couvert |
| Destruction des murs destructibles             | `roundRules.test.ts`                                         | Couvert |
| Explosions en chaîne                           | `roundRules.test.ts`                                         | Couvert |
| Apparition et ramassage des bonus / malus      | `roundRules.test.ts`, `drops.test.ts`                        | Couvert |
| Vies, invulnérabilité, élimination             | `round.test.ts`, `roundRules.test.ts`                        | Couvert |
| Fin de manche, fin de partie, classement       | `round.test.ts`, `gameSession.test.ts`, `gameServer.test.ts` | Couvert |
| Lobby de 2 à 4 joueurs                         | `lobbyManager.test.ts`, intégration WebSocket                | Couvert |
| Rejet des trames invalides (anti-triche)       | `validate.test.ts`, `gameServer.test.ts`                     | Couvert |
| Interface testable hors ligne (mocking)        | `net.test.ts` (`MockTransport`)                              | Couvert |

## 5. Couverture de code

Mesurée par `npm run coverage` (rapport publié en artefact `coverage` par la CI). Le client exclut
volontairement les couches graphiques (PixiJS, DOM, WebAudio), vérifiées par la recette.

| Périmètre             | Lignes | Branches | Commentaire                                                     |
| --------------------- | -----: | -------: | --------------------------------------------------------------- |
| **Serveur (total)**   |   95 % |     81 % |                                                                 |
| `engine/grid.ts`      |   95 % |     83 % |                                                                 |
| `engine/Round.ts`     |   97 % |     82 % |                                                                 |
| `engine/drops.ts`     |   91 % |     83 % |                                                                 |
| `game/GameSession.ts` |   98 % |     73 % |                                                                 |
| `lobby/*`             |   92 % |     74 % | Quelques cas d'erreur de `setColor` non exercés                 |
| `net/GameServer.ts`   |   90 % |     68 % | Branches des messages de salon (quitter, couleur) via le réseau |
| `net/validate.ts`     |  100 % |     98 % |                                                                 |
| **Client (total)**    |   80 % |     69 % | Modèle 96 %, contrôleur 97 %, entrées 97 %                      |

**Seuils bloquants** : `packages/server/vitest.config.ts` impose au serveur 90 % des lignes et des
instructions, 95 % des fonctions et 75 % des branches. En dessous, `npm run coverage` échoue et la
CI passe au rouge : la couverture ne peut plus régresser sans que ce soit visible.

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
