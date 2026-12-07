import { MAX_NAME_LENGTH } from '@bomberman/shared';
import { describe, expect, it } from 'vitest';
import { parseClientMessage } from '../src/net/validate.js';

describe('parseClientMessage', () => {
  it.each([
    [{ type: 'SET_NAME', payload: { name: 'Léa' } }],
    [{ type: 'LIST_LOBBIES', payload: {} }],
    [
      {
        type: 'CREATE_LOBBY',
        payload: {
          name: 'Arène',
          visibility: 'PRIVATE',
          settings: { lives: 2, rounds: 5, itemsEnabled: false },
        },
      },
    ],
    [{ type: 'JOIN_LOBBY', payload: { lobbyId: 'abc' } }],
    [{ type: 'JOIN_LOBBY', payload: { inviteCode: 'K7Q2P4' } }],
    [{ type: 'LEAVE_LOBBY', payload: {} }],
    [{ type: 'UPDATE_SETTINGS', payload: { settings: { timeLimitSeconds: 90 } } }],
    [{ type: 'SET_COLOR', payload: { color: 'green' } }],
    [{ type: 'START_GAME', payload: {} }],
    [{ type: 'MOVE', payload: { direction: 'LEFT' } }],
    [{ type: 'PLACE_BOMB', payload: {} }],
  ])('accepte un message %j bien formé', (raw) => {
    expect(parseClientMessage(raw)).toEqual(raw);
  });

  it('accepte une trame sans payload pour les messages qui n’en ont pas besoin', () => {
    expect(parseClientMessage({ type: 'PLACE_BOMB' })).toEqual({ type: 'PLACE_BOMB', payload: {} });
  });

  it.each([
    ['une valeur nulle', null],
    ['une chaîne', 'MOVE'],
    ['un tableau', [{ type: 'MOVE' }]],
    ['un objet sans type', { payload: {} }],
    ['un type non textuel', { type: 42 }],
    ['un type inconnu', { type: 'TELEPORT', payload: { x: 1, y: 1 } }],
    ['un pseudo absent', { type: 'SET_NAME', payload: {} }],
    ['un pseudo vide', { type: 'SET_NAME', payload: { name: '   ' } }],
    [
      'un pseudo trop long',
      { type: 'SET_NAME', payload: { name: 'x'.repeat(MAX_NAME_LENGTH + 1) } },
    ],
    ['un pseudo non textuel', { type: 'SET_NAME', payload: { name: 7 } }],
    [
      'une visibilité inconnue',
      { type: 'CREATE_LOBBY', payload: { name: 'A', visibility: 'SECRET' } },
    ],
    [
      'un réglage numérique envoyé en texte',
      {
        type: 'CREATE_LOBBY',
        payload: { name: 'A', visibility: 'PUBLIC', settings: { lives: '3' } },
      },
    ],
    [
      'un réglage booléen mal typé',
      { type: 'UPDATE_SETTINGS', payload: { settings: { itemsEnabled: 'oui' } } },
    ],
    ['des réglages absents', { type: 'UPDATE_SETTINGS', payload: {} }],
    ['un salon à rejoindre non désigné', { type: 'JOIN_LOBBY', payload: {} }],
    ['un identifiant de salon non textuel', { type: 'JOIN_LOBBY', payload: { lobbyId: 12 } }],
    ['une couleur hors palette', { type: 'SET_COLOR', payload: { color: 'black' } }],
    ['une direction inconnue', { type: 'MOVE', payload: { direction: 'DIAGONAL' } }],
    ['une direction en minuscules', { type: 'MOVE', payload: { direction: 'up' } }],
    ['un déplacement sans direction', { type: 'MOVE', payload: {} }],
  ])('rejette %s', (_label, raw) => {
    expect(parseClientMessage(raw)).toBeNull();
  });

  it('ne transmet au serveur que les champs attendus (anti-triche)', () => {
    expect(
      parseClientMessage({
        type: 'MOVE',
        playerId: 'un-autre-joueur',
        payload: { direction: 'UP', x: 7, y: 3 },
      }),
    ).toEqual({ type: 'MOVE', payload: { direction: 'UP' } });
    expect(parseClientMessage({ type: 'PLACE_BOMB', payload: { x: 5, y: 5, range: 99 } })).toEqual({
      type: 'PLACE_BOMB',
      payload: {},
    });
    expect(parseClientMessage({ type: 'START_GAME', payload: { force: true } })).toEqual({
      type: 'START_GAME',
      payload: {},
    });
  });
});
