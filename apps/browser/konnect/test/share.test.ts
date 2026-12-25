import { describe, expect, test } from 'vitest';
import { hasShareSheet, shareLink } from '#lib/share.ts';

const LINK = 'https://konnect.example/hub/c/channel/general?message=m1';

/** A browser's share sheet and clipboard, each as told to behave, and what they were given. */
function browser(o: { share?: 'ok' | 'closed' | 'refused'; clipboard?: 'ok' | 'refused' | 'none' } = {}) {
  const got = { shared: [] as unknown[], copied: [] as string[] };
  const nav = {
    ...(o.share ? { share: async (data?: ShareData) => {
      if (o.share === 'closed') throw new DOMException('closed', 'AbortError');
      if (o.share === 'refused') throw new DOMException('no', 'NotAllowedError');
      got.shared.push(data);
    } } : {}),
    ...(o.clipboard === 'none' ? {} : { clipboard: { writeText: async (text: string) => {
      if (o.clipboard === 'refused') throw new DOMException('no', 'NotAllowedError');
      got.copied.push(text);
    } } as Clipboard }),
  };
  return { nav, got };
}

describe('sharing a link', () => {
  test('is copied, unless the system\'s share sheet is asked for and there is one', async () => {
    const plain = browser({ share: 'ok' });
    expect(await shareLink(LINK, {}, plain.nav)).toBe('copied');
    expect(plain.got).toStrictEqual({ shared: [], copied: [LINK] });

    const none = browser();
    expect(hasShareSheet(none.nav)).toBe(false);
    expect(await shareLink(LINK, { sheet: true }, none.nav)).toBe('copied');
    expect(none.got.copied).toStrictEqual([LINK]);
  });

  test('goes to the share sheet as the link alone, and is not copied as well', async () => {
    const b = browser({ share: 'ok' });
    expect(hasShareSheet(b.nav)).toBe(true);
    expect(await shareLink(LINK, { sheet: true }, b.nav)).toBe('shared');
    expect(b.got).toStrictEqual({ shared: [{ url: LINK }], copied: [] });
  });

  test('a sheet the person closed copies nothing; one the browser wouldn\'t open copies the link', async () => {
    const closed = browser({ share: 'closed' });
    expect(await shareLink(LINK, { sheet: true }, closed.nav)).toBe('cancelled');
    expect(closed.got.copied).toStrictEqual([]);

    const refused = browser({ share: 'refused' });
    expect(await shareLink(LINK, { sheet: true }, refused.nav)).toBe('copied');
    expect(refused.got.copied).toStrictEqual([LINK]);
  });

  test('says so where the link can\'t be copied: a clipboard that refuses, or none', async () => {
    expect(await shareLink(LINK, {}, browser({ clipboard: 'refused' }).nav)).toBe('failed');
    expect(await shareLink(LINK, {}, browser({ clipboard: 'none' }).nav)).toBe('failed');
    // And a share sheet that wouldn't open, with nowhere to copy to either.
    expect(await shareLink(LINK, { sheet: true }, browser({ share: 'refused', clipboard: 'none' }).nav)).toBe('failed');
  });
});
