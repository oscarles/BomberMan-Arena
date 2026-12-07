import {
  DEFAULT_LOBBY_SETTINGS,
  ITEM_TYPES,
  PLAYER_COLORS,
  type Cell,
  type Direction,
  type GameEventMessage,
  type ItemType,
  type LobbySettings,
} from '@bomberman/shared';
import { describe, expect, it } from 'vitest';
import type { DropTable } from '../src/engine/drops.js';
import { GAME_CONFIG as CFG } from '../src/engine/gameConfig.js';
import { createRng } from '../src/engine/rng.js';
import { Round, type PlayerStats } from '../src/engine/Round.js';

type EventOf<T extends GameEventMessage['type']> = Extract<GameEventMessage, { type: T }>;

/** Fin de la protection initiale : à partir de cet instant, les flammes blessent. */
const VULNERABLE = CFG.invulnerabilityMs;

const emptyStats = (): PlayerStats => ({
  kills: 0,
  livesLost: 0,
  bombsPlaced: 0,
  itemsCollected: 0,
});

/** Table de drop qui lâche toujours l'objet demandé (ou jamais rien). */
function dropTable(item: ItemType | null): DropTable {
  const weights = Object.fromEntries(ITEM_TYPES.map((t) => [t, t === item ? 1 : 0]));
  return { dropChance: item ? 1 : 0, weights: weights as DropTable['weights'] };
}

/**
 * Manche à quatre joueurs (un par coin) dans une arène vidée de ses cubes destructibles : chaque
 * test pose lui-même les cubes dont il a besoin, ce qui rend les scénarios lisibles et déterministes.
 * `left` est le joueur du coin (1,1), `right` celui du coin (13,1) : ils partagent la ligne 1.
 */
function arena(options: { settings?: Partial<LobbySettings>; drop?: ItemType | null } = {}) {
  const events: GameEventMessage[] = [];
  const participants = ['p1', 'p2', 'p3', 'p4'].map((id, i) => ({
    id,
    name: id,
    color: PLAYER_COLORS[i] ?? 'red',
    stats: emptyStats(),
  }));
  const round = new Round({
    roundNumber: 1,
    totalRounds: 1,
    participants,
    settings: { ...DEFAULT_LOBBY_SETTINGS, ...options.settings },
    rng: createRng(1),
    dropTable: dropTable(options.drop ?? null),
    now: 0,
    emit: (event) => events.push(event),
  });
  for (let y = 0; y < round.grid.height; y++)
    for (let x = 0; x < round.grid.width; x++)
      if (round.grid.get(x, y) === 'BLOCK') round.grid.set(x, y, 'EMPTY');

  const idAt = (x: number, y: number) =>
    round.snapshot(0).players.find((p) => p.x === x && p.y === y)?.id ?? '';
  const stats = (id: string) => participants.find((p) => p.id === id)?.stats ?? emptyStats();
  const player = (id: string, now: number) => round.snapshot(now).players.find((p) => p.id === id);
  const of = <T extends GameEventMessage['type']>(type: T) =>
    events.filter((e): e is EventOf<T> => e.type === type);

  /** Enchaîne `steps` déplacements à vitesse normale et renvoie l'instant du dernier. */
  const walk = (id: string, direction: Direction, steps: number, from: number): number => {
    let t = from;
    for (let i = 0; i < steps; i++) {
      if (i > 0) t += CFG.baseMoveIntervalMs;
      expect(round.move(id, direction, t)).toBe('MOVED');
    }
    return t;
  };

  return { round, events, left: idAt(1, 1), right: idAt(13, 1), stats, player, of, walk };
}

const sortCells = (cells: Cell[]) =>
  cells.map((c) => `${c.x},${c.y}`).sort((a, b) => a.localeCompare(b));

describe('Round : explosions', () => {
  it('détruit le premier cube touché dans chaque direction et arrête le souffle dessus', () => {
    const { round, left, of } = arena();
    round.grid.set(2, 1, 'BLOCK');
    round.grid.set(3, 1, 'BLOCK');
    round.grid.set(1, 3, 'BLOCK');

    round.placeBomb(left, 0);
    round.update(CFG.bombFuseMs);

    const [explosion] = of('BOMB_EXPLODED');
    expect(sortCells(explosion!.payload.destroyedBlocks)).toEqual(['1,3', '2,1']);
    expect(sortCells(explosion!.payload.cells)).toEqual(['1,1', '1,2', '1,3', '2,1']);
    expect(round.grid.get(2, 1)).toBe('EMPTY');
    expect(round.grid.get(3, 1)).toBe('BLOCK');
  });

  it("s'arrête sur les murs de bordure et les piliers indestructibles", () => {
    const { round, left, of, walk } = arena();
    walk(left, 'RIGHT', 1, 0);
    round.placeBomb(left, 0);
    round.update(CFG.bombFuseMs);

    // Bombe en (2,1) : pilier en (2,2) en dessous, bordure en (2,0) au-dessus.
    const [explosion] = of('BOMB_EXPLODED');
    expect(sortCells(explosion!.payload.cells)).toEqual(['1,1', '2,1', '3,1', '4,1']);
    expect(round.grid.get(2, 2)).toBe('WALL');
  });

  it('fait exploser en chaîne les bombes prises dans le souffle, avant leur propre mèche', () => {
    const { round, left, right, of, walk } = arena();
    round.placeBomb(left, 0);
    const t = walk(right, 'LEFT', 10, 0);
    round.placeBomb(right, t);
    const rightBomb = of('BOMB_PLACED').find((e) => e.payload.bomb.ownerId === right);
    expect(rightBomb?.payload.bomb).toMatchObject({ x: 3, y: 1 });

    round.update(CFG.bombFuseMs);

    const exploded = of('BOMB_EXPLODED').map((e) => e.payload.bombId);
    expect(exploded).toHaveLength(2);
    expect(exploded).toContain(rightBomb!.payload.bomb.id);
    expect(round.snapshot(CFG.bombFuseMs).bombs).toHaveLength(0);
  });

  it('empêche de marcher sur une case occupée par une bombe', () => {
    const { round, left, walk } = arena();
    round.placeBomb(left, 0);
    walk(left, 'RIGHT', 1, 0);
    expect(round.move(left, 'LEFT', CFG.baseMoveIntervalMs)).toBe('BLOCKED');
  });
});

describe('Round : objets', () => {
  /** Détruit un cube en (2,1) et attend la fin des flammes : l'objet tiré attend à côté de `left`. */
  function arenaWithItem(drop: ItemType, settings?: Partial<LobbySettings>) {
    const setup = arena({ drop, settings });
    setup.round.grid.set(2, 1, 'BLOCK');
    setup.round.placeBomb(setup.left, 0);
    setup.round.update(CFG.bombFuseMs);
    setup.round.update(CFG.bombFuseMs + CFG.flameDurationMs);
    return { ...setup, t: CFG.bombFuseMs + CFG.flameDurationMs + 100 };
  }

  it("un cube détruit lâche l'objet tiré dans la table de probabilités", () => {
    const { of } = arenaWithItem('BOMB_UP');
    const [spawned] = of('ITEM_SPAWNED');
    expect(spawned?.payload.item).toMatchObject({ type: 'BOMB_UP', x: 2, y: 1 });
  });

  it("aucun objet n'apparaît quand les objets sont désactivés dans le salon", () => {
    const { of } = arenaWithItem('BOMB_UP', { itemsEnabled: false });
    expect(of('BOMB_EXPLODED')).toHaveLength(1);
    expect(of('ITEM_SPAWNED')).toHaveLength(0);
  });

  it.each([
    ['RANGE_UP', { bombRange: CFG.startRange + 1 }],
    ['BOMB_UP', { maxBombs: CFG.startBombs + 1 }],
    ['SPEED_UP', { speedLevel: 1 }],
    ['SLOW', { slowed: true }],
  ] as const)('ramasser %s applique son effet au joueur', (item, effect) => {
    const { round, left, t, of, player, stats } = arenaWithItem(item);
    expect(round.move(left, 'RIGHT', t)).toBe('MOVED');

    const [picked] = of('ITEM_PICKED');
    expect(picked?.payload).toMatchObject({ playerId: left, itemType: item });
    expect(player(left, t)).toMatchObject(effect);
    expect(stats(left).itemsCollected).toBe(1);
    expect(round.snapshot(t).items).toHaveLength(0);
  });

  it('BOMB_UP permet de poser deux bombes en même temps, pas trois', () => {
    const { round, left, t, walk } = arenaWithItem('BOMB_UP');
    walk(left, 'RIGHT', 1, t);
    expect(round.placeBomb(left, t)).toBe(true);
    const t2 = walk(left, 'RIGHT', 1, t + CFG.baseMoveIntervalMs);
    expect(round.placeBomb(left, t2)).toBe(true);
    walk(left, 'RIGHT', 1, t2 + CFG.baseMoveIntervalMs);
    expect(round.placeBomb(left, t2 + CFG.baseMoveIntervalMs)).toBe(false);
  });

  it('SPEED_UP raccourcit le délai entre deux pas', () => {
    const { round, left, t } = arenaWithItem('SPEED_UP');
    round.move(left, 'RIGHT', t);
    const next = t + CFG.baseMoveIntervalMs;
    expect(round.move(left, 'RIGHT', next)).toBe('MOVED');
    const boosted = Math.round(CFG.baseMoveIntervalMs / (1 + CFG.speedBonusPerLevel));
    expect(round.move(left, 'RIGHT', next + boosted - 1)).toBe('COOLDOWN');
    expect(round.move(left, 'RIGHT', next + boosted)).toBe('MOVED');
  });

  it('SLOW ralentit le joueur pendant sa durée, puis signale la fin du malus', () => {
    const { round, left, t, of } = arenaWithItem('SLOW');
    round.move(left, 'RIGHT', t);
    const next = t + CFG.baseMoveIntervalMs;
    expect(round.move(left, 'RIGHT', next)).toBe('MOVED');
    const slowed = Math.round(CFG.baseMoveIntervalMs * CFG.slowMultiplier);
    expect(round.move(left, 'RIGHT', next + slowed - 1)).toBe('COOLDOWN');

    round.update(t + CFG.slowDurationMs);
    const last = of('PLAYER_UPDATED')
      .filter((e) => e.payload.player.id === left)
      .at(-1);
    expect(last?.payload.player.slowed).toBe(false);
  });

  it('SURPRISE_BOMB pose une bombe sous le joueur, même au-delà de sa limite', () => {
    const { round, left, t, of } = arenaWithItem('SURPRISE_BOMB');
    expect(round.placeBomb(left, t)).toBe(true);
    round.move(left, 'RIGHT', t);

    const placed = of('BOMB_PLACED').filter((e) => e.payload.bomb.ownerId === left);
    expect(placed.at(-1)?.payload.bomb).toMatchObject({ x: 2, y: 1 });
    expect(round.snapshot(t).bombs).toHaveLength(2);
  });

  it('un objet pris dans une explosion est détruit', () => {
    const { round, left, t, of, walk } = arenaWithItem('RANGE_UP');
    const itemId = of('ITEM_SPAWNED')[0]!.payload.item.id;
    round.placeBomb(left, t);
    walk(left, 'DOWN', 3, t);
    round.update(t + CFG.bombFuseMs);

    expect(of('ITEM_DESTROYED').map((e) => e.payload.itemId)).toEqual([itemId]);
    expect(round.snapshot(t + CFG.bombFuseMs).items).toHaveLength(0);
  });
});

describe('Round : dégâts et élimination', () => {
  /** `left` pose une bombe après sa protection et se met à l'abri en (1,4). */
  function bombThenHide() {
    const setup = arena();
    const t = VULNERABLE + 100;
    setup.round.placeBomb(setup.left, t);
    setup.walk(setup.left, 'DOWN', 3, t);
    const explodesAt = t + CFG.bombFuseMs;
    setup.round.update(explodesAt);
    return { ...setup, explodesAt };
  }

  it('un joueur qui entre dans des flammes encore actives perd une vie et réapparaît', () => {
    const { round, left, explodesAt, player } = bombThenHide();
    expect(player(left, explodesAt)?.lives).toBe(DEFAULT_LOBBY_SETTINGS.lives);

    const t = explodesAt + 100;
    expect(round.move(left, 'UP', t)).toBe('MOVED');
    round.update(t);

    expect(player(left, t)).toMatchObject({
      lives: DEFAULT_LOBBY_SETTINGS.lives - 1,
      x: 1,
      y: 1,
      invulnerable: true,
    });
  });

  it('une fois les flammes dissipées, la case redevient sûre', () => {
    const { round, left, explodesAt, player } = bombThenHide();
    const t = explodesAt + CFG.flameDurationMs;
    round.update(t);
    expect(round.move(left, 'UP', t)).toBe('MOVED');
    round.update(t + 1);
    expect(player(left, t + 1)?.lives).toBe(DEFAULT_LOBBY_SETTINGS.lives);
  });

  it("le poseur de la bombe est crédité de l'élimination", () => {
    const { round, left, right, of, stats, walk } = arena({ settings: { lives: 1 } });
    walk(right, 'LEFT', 10, 0);
    round.placeBomb(left, 1500);
    walk(left, 'DOWN', 3, 1500);
    round.update(1500 + CFG.bombFuseMs);

    expect(of('PLAYER_ELIMINATED').map((e) => e.payload)).toEqual([
      { playerId: right, killerId: left },
    ]);
    expect(stats(left).kills).toBe(1);
    expect(stats(right).livesLost).toBe(1);
  });

  it("se faire exploser par sa propre bombe n'est crédité à personne", () => {
    const { round, left, of, stats } = arena({ settings: { lives: 1 } });
    round.placeBomb(left, VULNERABLE);
    round.update(VULNERABLE + CFG.bombFuseMs);

    expect(of('PLAYER_ELIMINATED').map((e) => e.payload)).toEqual([
      { playerId: left, killerId: null },
    ]);
    expect(stats(left).kills).toBe(0);
  });

  it("la manche se termine quand il ne reste qu'un joueur, déclaré vainqueur", () => {
    const { round, left } = arena();
    for (const id of ['p1', 'p2', 'p3', 'p4'].filter((id) => id !== left))
      round.removePlayer(id, 100);
    expect(round.finished).toBe(false);
    round.update(100);
    expect(round.finished).toBe(true);
    expect(round.winnerId).toBe(left);
    expect(round.move(left, 'RIGHT', 200)).toBe('FINISHED');
  });

  it('la mort subite écrase le joueur resté sur une case qui se referme', () => {
    const { round, left, of } = arena({ settings: { timeLimitSeconds: 30 } });
    round.update(30_000);

    expect(of('SUDDEN_DEATH_STARTED')).toHaveLength(1);
    expect(sortCells(of('ARENA_SHRUNK')[0]!.payload.cells)).toContain('1,1');
    expect(of('PLAYER_ELIMINATED').map((e) => e.payload)).toContainEqual({
      playerId: left,
      killerId: null,
    });
  });
});
