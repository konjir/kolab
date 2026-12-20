import { describe, expect, test } from 'vitest';
import { uploadsInMessage } from '@konjir/uploads/links';
import { carries } from '../src/carries.ts';

const O = 'https://konnect.example';
const MINE = '01J0000000000000000000000A';
const OTHER = '01J0000000000000000000000B';
const link = (id: string) => `${O}/hub/uploads/${id}/a.txt`;

describe("a message's own files, and its references to others'", () => {
  const text = `see\n${link(OTHER)}\nfor that\n\n📎 a.txt · 1 B\n${link(MINE)}`;
  const at = { messageId: 'm2', ownPending: [] };
  const take = (known: Record<string, { id: string; link: string; message_id: string | null } | null>) =>
    uploadsInMessage(text, 'hub', undefined, (ref, line) => carries(ref, at, known[ref.id], line.captioned));

  test('read: only those sent with this message are taken; a link to another message\'s file stays where it is, as words', () => {
    const got = take({ [MINE]: { id: MINE, link: link(MINE), message_id: 'm2' }, [OTHER]: { id: OTHER, link: link(OTHER), message_id: 'm1' } });
    expect(got?.refs.map((r) => r.id)).toStrictEqual([MINE]);
    expect(got?.words).toBe(`see\n${link(OTHER)}\nfor that`);
  });

  test('not read yet: one with a 📎 line above it, as the server writes a message\'s files, until it is read; one the reader can\'t see stays words', () => {
    expect(take({})?.refs.map((r) => r.id)).toStrictEqual([MINE]);
    expect(take({ [MINE]: null })).toBeUndefined();
  });

  test("the reader's own, still being sent, are taken", () => {
    const ref = uploadsInMessage(`📎 a\n${link(MINE)}`, 'hub')!.refs[0]!;
    expect(carries(ref, { messageId: 'nonce', ownPending: [MINE] }, undefined, false)).toBe(true);
    expect(carries(ref, { messageId: 'm9', ownPending: [] }, { id: MINE, link: link(MINE), message_id: 'm2' }, true)).toBe(false);
  });
});
