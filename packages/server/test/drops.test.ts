import { BONUS_ITEMS, type ItemType } from '@bomberman/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DROP_TABLE, rollDrop, type DropTable } from '../src/engine/drops.js';
import { createRng, type Rng } from '../src/engine/rng.js';

/** Générateur qui renvoie les valeurs données, dans l'ordre, et échoue s'il est trop sollicité. */
function fixedRng(...values: number[]): Rng {
  return {
    next: () => {
      const value = values.shift();
      if (value === undefined) throw new Error('Tirage aléatoire inattendu');
      return value;
    },
    int: () => 0,
    shuffle: (items) => [...items],
  };
}

const ALL_ITEMS = { itemsEnabled: true, malusEnabled: true };
const BONUS_ONLY = { itemsEnabled: true, malusEnabled: false };

/** Cinq objets de même poids : le second tirage `r` désigne le `floor(r * 5)`-ième. */
const EQUAL: DropTable = {
  dropChance: 1,
  weights: { RANGE_UP: 1, BOMB_UP: 1, SPEED_UP: 1, SURPRISE_BOMB: 1, SLOW: 1 },
};

describe('rollDrop', () => {
  it('ne tire rien, sans même consommer de hasard, quand les objets sont désactivés', () => {
    expect(rollDrop(EQUAL, fixedRng(), { itemsEnabled: false, malusEnabled: true })).toBeNull();
  });

  it('ne lâche rien quand le premier tirage atteint la probabilité de drop', () => {
    const table = { ...EQUAL, dropChance: 0.3 };
    expect(rollDrop(table, fixedRng(0.3), ALL_ITEMS)).toBeNull();
    expect(rollDrop(table, fixedRng(0.29, 0), ALL_ITEMS)).toBe('RANGE_UP');
  });

  it.each([
    [0, 'RANGE_UP'],
    [0.21, 'BOMB_UP'],
    [0.41, 'SPEED_UP'],
    [0.61, 'SURPRISE_BOMB'],
    [0.99, 'SLOW'],
  ] as const)('un second tirage de %f désigne %s (poids égaux)', (roll, expected) => {
    expect(rollDrop(EQUAL, fixedRng(0, roll), ALL_ITEMS)).toBe(expected);
  });

  it('exclut les malus quand ils sont désactivés dans le salon', () => {
    expect(rollDrop(EQUAL, fixedRng(0, 0.99), BONUS_ONLY)).toBe('SPEED_UP');
    const rng = createRng(7);
    for (let i = 0; i < 1000; i++) {
      const item = rollDrop(EQUAL, rng, BONUS_ONLY);
      expect(BONUS_ITEMS).toContain(item);
    }
  });

  it('ignore les poids négatifs et ne lâche rien si tous les poids sont nuls', () => {
    const negative: DropTable = {
      dropChance: 1,
      weights: { RANGE_UP: -10, BOMB_UP: 1, SPEED_UP: 0, SURPRISE_BOMB: 0, SLOW: 0 },
    };
    expect(rollDrop(negative, fixedRng(0, 0), ALL_ITEMS)).toBe('BOMB_UP');
    expect(rollDrop(negative, fixedRng(0, 0.99), ALL_ITEMS)).toBe('BOMB_UP');

    const empty: DropTable = { ...negative, weights: { ...negative.weights, BOMB_UP: 0 } };
    expect(rollDrop(empty, fixedRng(0, 0.5), ALL_ITEMS)).toBeNull();
  });

  it('respecte la table par défaut sur un grand nombre de cubes détruits', () => {
    const rng = createRng(2024);
    const counts = new Map<ItemType | null, number>();
    const draws = 20_000;
    for (let i = 0; i < draws; i++) {
      const item = rollDrop(DEFAULT_DROP_TABLE, rng, ALL_ITEMS);
      counts.set(item, (counts.get(item) ?? 0) + 1);
    }
    const dropped = draws - (counts.get(null) ?? 0);
    expect(dropped / draws).toBeCloseTo(DEFAULT_DROP_TABLE.dropChance, 1);

    const totalWeight = Object.values(DEFAULT_DROP_TABLE.weights).reduce((a, b) => a + b, 0);
    for (const [item, weight] of Object.entries(DEFAULT_DROP_TABLE.weights)) {
      const share = (counts.get(item as ItemType) ?? 0) / dropped;
      expect(Math.abs(share - weight / totalWeight)).toBeLessThan(0.03);
    }
  });
});
