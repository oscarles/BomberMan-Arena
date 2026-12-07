# Déploiement

## Variables d'environnement (serveur)

| Variable  | Défaut                | Rôle                                                         |
| --------- | --------------------- | ------------------------------------------------------------ |
| `PORT`    | `8080`                | Port d'écoute HTTP + WebSocket                               |
| `DB_PATH` | `./data/bomberman.db` | Fichier SQLite des probabilités de drop (`:memory:` en test) |

## En local (sans Docker)

```bash
npm install
npm run build
PORT=8080 npm run dev:server     # ou : node packages/server/dist/index.js
curl localhost:8080/health       # -> { "status": "ok" }
```

Sous PowerShell : `$env:PORT=8080; npm run dev:server`.

## Avec Docker

Le `Dockerfile` à la racine construit une image en deux étapes (build TypeScript puis image de
production allégée, `node:24-alpine`) :

```bash
docker compose up --build
```

`docker-compose.yml` publie le port `8080` et monte un volume nommé (`bomberman-data`) sur
`/data`, pour que la base SQLite des probabilités de drop survive aux redémarrages du conteneur.

```mermaid
graph LR
    subgraph Image Docker
        A["Étape build<br/>npm ci, build shared + server"] --> B["Étape finale<br/>node:24-alpine + dist/"]
    end
    B -->|expose 8080| Host[Hôte]
    B -->|lit/écrit| Vol[("Volume bomberman-data<br/>/data/bomberman.db")]
```

Le `.dockerignore` limite le contexte de build à `shared` et `server` : ni `node_modules`, ni le
client, ni `.git` ne sont envoyés au démon Docker.

L'image publiée par la CI (voir plus bas) peut aussi être récupérée directement :

```bash
docker run -p 8080:8080 ghcr.io/oscarles/bomberman-arena-server:latest
```

## Client (exécutable natif)

Le client n'est pas dockerisé : il est livré en **exécutable Windows portable** généré par
electron-builder (`packages/client/release/Bomberman Arena <version>.exe`).

```bash
npm run build -w @bomberman/shared
npm run package -w @bomberman/client
```

La version d'Electron est fixée exactement dans `packages/client/package.json` : electron-builder
télécharge les binaires correspondant à une version précise et refuse une plage (`^45.0.0`).

## CI/CD

Le workflow [`ci.yml`](../.github/workflows/ci.yml) s'exécute à chaque `push` et `pull_request`.
Un nouveau push sur la même branche annule l'exécution précédente.

```mermaid
graph LR
    A["Build, lint et tests<br/>(ubuntu)"] --> B["Image Docker du serveur<br/>(ubuntu)"]
    A --> C["Exécutable Windows du client<br/>(windows)"]
    B -->|main, tags v*| R[("GHCR")]
    C -->|chaque push| Art[["Artefact .exe"]]
    C -->|tags v*| Rel[["Release GitHub"]]
```

1. **Build, lint et tests** : compile tout le monorepo, ESLint, Prettier, puis la suite Vitest avec
   couverture (rapport téléchargeable en artefact `coverage`).
2. **Image Docker du serveur** : valide `docker-compose.yml`, construit l'image, la démarre et
   vérifie `GET /health`. Sur `main` et sur les tags `v*`, l'image est publiée sur GitHub Container
   Registry (`ghcr.io/oscarles/bomberman-arena-server`, étiquetée par commit, branche ou tag, et
   `latest` pour les versions).
3. **Exécutable Windows du client** : génère le `.exe` portable sur un runner Windows et le publie
   en artefact `bomberman-arena-windows`. Sur un tag `v*` (ex. `v1.0.0`), il est attaché à la
   release GitHub créée automatiquement.

Les jobs 2 et 3 ne démarrent que si le premier réussit : l'échec de n'importe quelle étape rend le
pipeline rouge, comme l'exige le cahier des charges (§4.2).
