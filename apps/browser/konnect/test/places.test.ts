import { describe, expect, it } from 'vitest';
import { placesOf, rankPlaces } from '../src/lib/finder/places.ts';

const places = placesOf('hub', [{ name: 'researcher', purpose: 'Reads papers' }, { name: 'agents-lead', purpose: '' }]);
const found = (typed: string) => rankPlaces(places, typed).map((p) => p.key);

describe("the finder's Set up", () => {
  it('finds a profile by its name', () => expect(found('resea')).toStrictEqual(['profile:researcher']));
  it('finds a screen by what else it is called, after those with the name itself', () => {
    expect(found('mcp')).toStrictEqual(['profiles']);
    expect(found('invite')).toStrictEqual(['members']);
    expect(found('agents')).toStrictEqual(['agents', 'profile:agents-lead']);
    expect(found('profiles')[0]).toBe('profiles');
  });
  it('waits for two characters, and leaves # and @ to conversations', () => {
    expect(found('r')).toStrictEqual([]);
    expect(found('#researcher')).toStrictEqual([]);
    expect(found('@researcher')).toStrictEqual([]);
  });
  it('offers four at most', () => expect(rankPlaces(placesOf('hub', Array.from({ length: 9 }, (_, i) => ({ name: `rev-${i}`, purpose: '' }))), 'rev')).toHaveLength(4));
});

describe('instructions and memory, which are two screens', () => {
  it('finds each by its own name, and memory no longer under instructions', () => {
    expect(found('memory')).toStrictEqual(['memory']);
    expect(found('notes')).toStrictEqual(['memory']);
    expect(found('instructions')[0]).toBe('instructions');
    expect(places.find((p) => p.key === 'memory')?.href).toBe('/hub/memory');
  });
});
