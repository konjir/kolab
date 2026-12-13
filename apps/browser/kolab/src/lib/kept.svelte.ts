/**
 * The items of a list that `keep` keeps, read page after page until there are `want` of them or the
 * list ends, at most `cap` pages (apps/web's useKept): a section filtered in the page shows what its
 * count counts, not just what the first page held. Read again with everything else (app.refresh).
 * Call it while a component is set up.
 */
import type { WebPaged } from '@konjir/types';
import { createQuery } from '@tanstack/svelte-query';
import { app } from './app.svelte.ts';

export function kept<T extends WebPaged, I>(path: () => string, items: (p: T) => I[], keep: (i: I) => boolean, want: () => number, cap = 20) {
  const q = createQuery(() => ({
    queryKey: [...app.key(path()), 'kept', want()],
    queryFn: async () => {
      const p0 = path();
      const out: I[] = [];
      let cursor: string | null = null;
      for (let n = 0; n < cap; n++) {
        const p: T = await app.read<T>(cursor ? `${p0}${p0.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : p0);
        out.push(...items(p).filter(keep));
        cursor = p.next;
        if (!cursor || out.length >= want()) break;
      }
      return out;
    },
    enabled: !!app.me,
  }), () => app.cache);
  return {
    /** What was kept, once read (an empty list if the read failed). */
    get items() { return q.data ?? (q.error ? [] : undefined); },
    get error() { return q.error ? (q.error as Error).message : undefined; },
  };
}
