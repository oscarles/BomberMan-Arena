import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LobbySettings } from '@bomberman/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_DROP_TABLE } from '../../src/engine/drops.js';
import { GAME_CONFIG } from '../../src/engine/gameConfig.js';
import { GameServer } from '../../src/net/GameServer.js';
import { TestClient } from './testClient.js';

describe('GameServer (intégration WebSocket)', () => {
  let httpServer: Server;
  let gameServer: GameServer;
  let url: string;
  let clients: TestClient[];

  beforeEach(async () => {
    httpServer = createServer();
    gameServer = new GameServer(httpServer, () => DEFAULT_DROP_TABLE);
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    url = `ws://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
    clients = [];
  });

  afterEach(async () => {
    await Promise.all(clients.map((c) => c.close()));
    gameServer.close();
    httpServer.close();
  });

  async function connect(): Promise<TestClient> {
    const client = await TestClient.connect(url);
    clients.push(client);
    return client;
  }

  /** Un hôte crée un salon public, un invité le rejoint. */
  async function lobbyOfTwo(settings?: Partial<LobbySettings>) {
    const host = await connect();
    const guest = await connect();
    host.send({ type: 'CREATE_LOBBY', payload: { name: 'Arène', visibility: 'PUBLIC', settings } });
    const lobbyId = (await host.next('LOBBY_UPDATED')).payload.lobby.id;
    guest.send({ type: 'JOIN_LOBBY', payload: { lobbyId } });
    await host.next('LOBBY_UPDATED', (m) => m.payload.lobby.players.length === 2);
    await guest.next('LOBBY_UPDATED');
    return { host, guest, lobbyId };
  }

  /** Salon de deux joueurs dont la partie vient de démarrer. */
  async function gameOfTwo(settings?: Partial<LobbySettings>) {
    const lobby = await lobbyOfTwo(settings);
    lobby.host.send({ type: 'START_GAME', payload: {} });
    const { snapshot } = (await lobby.host.next('ROUND_STARTED')).payload;
    await lobby.guest.next('ROUND_STARTED');
    return { ...lobby, snapshot };
  }

  it('rejette une trame illisible ou inconnue sans couper la connexion', async () => {
    const client = await connect();
    client.sendRaw('pas du json');
    await client.next('ERROR', (m) => m.payload.code === 'INVALID_MESSAGE');
    client.sendRaw(JSON.stringify({ type: 'TELEPORT', payload: { x: 7, y: 5 } }));
    await client.next('ERROR', (m) => m.payload.code === 'INVALID_MESSAGE');

    client.send({ type: 'LIST_LOBBIES', payload: {} });
    expect((await client.next('LOBBY_LIST')).payload.lobbies).toEqual([]);
  });

  it("refuse les actions de jeu tant que la partie n'a pas commencé (NOT_IN_GAME)", async () => {
    const { host } = await lobbyOfTwo();
    host.send({ type: 'MOVE', payload: { direction: 'UP' } });
    await host.next('ERROR', (m) => m.payload.code === 'NOT_IN_GAME');
    host.send({ type: 'PLACE_BOMB', payload: {} });
    await host.next('ERROR', (m) => m.payload.code === 'NOT_IN_GAME');
  });

  it("cache un salon privé de la liste publique et ne l'ouvre qu'avec son code", async () => {
    const host = await connect();
    const guest = await connect();
    host.send({ type: 'CREATE_LOBBY', payload: { name: 'Privé', visibility: 'PRIVATE' } });
    const { lobby } = (await host.next('LOBBY_UPDATED')).payload;
    expect(lobby.inviteCode).toMatch(/^[A-Z2-9]{6}$/);

    guest.send({ type: 'LIST_LOBBIES', payload: {} });
    expect((await guest.next('LOBBY_LIST')).payload.lobbies).toEqual([]);

    // Ni 0 ni O dans l'alphabet des codes : ce code ne peut jamais exister.
    guest.send({ type: 'JOIN_LOBBY', payload: { inviteCode: '0000OO' } });
    await guest.next('ERROR', (m) => m.payload.code === 'INVALID_INVITE_CODE');

    guest.send({ type: 'JOIN_LOBBY', payload: { inviteCode: lobby.inviteCode! } });
    const joined = await guest.next('LOBBY_UPDATED');
    expect(joined.payload.lobby.players.map((p) => p.id)).toEqual([host.id, guest.id]);
  });

  it('propage aux autres joueurs le pseudo choisi dans le salon', async () => {
    const { host, guest } = await lobbyOfTwo();
    guest.send({ type: 'SET_NAME', payload: { name: 'Bob' } });
    const update = await host.next('LOBBY_UPDATED');
    expect(update.payload.lobby.players.find((p) => p.id === guest.id)?.name).toBe('Bob');
  });

  it("promeut l'invité au rang d'hôte quand l'hôte se déconnecte du salon", async () => {
    const { host, guest } = await lobbyOfTwo();
    await host.close();
    const update = await guest.next('LOBBY_UPDATED');
    expect(update.payload.lobby.hostId).toBe(guest.id);
    expect(update.payload.lobby.players).toHaveLength(1);
  });

  it('refuse de rejoindre un salon dont la partie a déjà commencé (GAME_IN_PROGRESS)', async () => {
    const { lobbyId } = await gameOfTwo();
    const latecomer = await connect();
    latecomer.send({ type: 'JOIN_LOBBY', payload: { lobbyId } });
    await latecomer.next('ERROR', (m) => m.payload.code === 'GAME_IN_PROGRESS');
  });

  it('limite la vitesse de déplacement côté serveur, quel que soit le rythme des MOVE', async () => {
    const { host, snapshot } = await gameOfTwo();
    const me = snapshot.players.find((p) => p.id === host.id)!;
    const direction = me.x === 1 ? 'RIGHT' : 'LEFT';
    for (let i = 0; i < 5; i++) host.send({ type: 'MOVE', payload: { direction } });

    await host.next('POSITION_UPDATED', (m) => m.payload.playerId === host.id);
    await new Promise((resolve) => setTimeout(resolve, GAME_CONFIG.baseMoveIntervalMs / 2));
    const moves = host.all('POSITION_UPDATED').filter((m) => m.payload.playerId === host.id);
    expect(moves).toHaveLength(1);
  });

  it("diffuse la pose puis l'explosion d'une bombe à tous les joueurs", async () => {
    const { host, guest } = await gameOfTwo();
    host.send({ type: 'PLACE_BOMB', payload: {} });
    const placed = await guest.next('BOMB_PLACED');
    expect(placed.payload.bomb.ownerId).toBe(host.id);

    const exploded = await guest.next(
      'BOMB_EXPLODED',
      (m) => m.payload.bombId === placed.payload.bomb.id,
      GAME_CONFIG.bombFuseMs + 1000,
    );
    expect(exploded.payload.cells).toContainEqual({
      x: placed.payload.bomb.x,
      y: placed.payload.bomb.y,
    });
  }, 10_000);

  it('élimine un joueur qui se déconnecte en pleine partie et termine la partie', async () => {
    const { host, guest } = await gameOfTwo({ rounds: 1 });
    const guestId = guest.id;
    await guest.close();

    await host.next('PLAYER_ELIMINATED', (m) => m.payload.playerId === guestId);
    expect((await host.next('ROUND_ENDED')).payload.winnerId).toBe(host.id);

    const { leaderboard } = (
      await host.next('GAME_ENDED', () => true, GAME_CONFIG.intermissionMs + 1000)
    ).payload;
    expect(leaderboard.map((e) => [e.playerId, e.rank, e.left])).toEqual([
      [host.id, 1, false],
      [guestId, 2, true],
    ]);

    const lobby = (await host.next('LOBBY_UPDATED')).payload.lobby;
    expect(lobby.status).toBe('WAITING');
    expect(lobby.players.map((p) => p.id)).toEqual([host.id]);
  }, 10_000);
});
