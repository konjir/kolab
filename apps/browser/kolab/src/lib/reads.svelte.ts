/**
 * Reads of Kolab's web views as the screens make them, through TanStack Query: apps/web's useRead,
 * usePaged and useMore. Each is read again when an action ends or Kolab's live stream says
 * something changed (app.refresh), a paged one as many pages as were shown. Call them while a
 * component is set up; `path` is a function, so a read follows the props it is made from.
 */
import type { WebPaged } from '@konjir/types';
import { createInfiniteQuery, createQuery } from '@tanstack/svelte-query';
import { app } from './app.svelte.ts';

const withCursor = (path: string, cursor: string) => `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`;
const message = (e: unknown) => (e ? (e as Error).message : undefined);

/** One view, read whole. */
export function read<T>(path: () => string, opts: { enabled?: () => boolean } = {}) {
  const q = createQuery(() => ({
    queryKey: app.key(path()),
    queryFn: () => app.read<T>(path()),
    enabled: !!app.me && (opts.enabled?.() ?? true),
  }), () => app.cache);
  return {
    get data() { return q.data; },
    get error() { return message(q.error); },
  };
}

/** A list read a page at a time (W2.21): the first page, then each page `more` asks for, in order. */
export function paged<T extends WebPaged>(path: () => string) {
  const q = createInfiniteQuery(() => ({
    queryKey: app.key(path()),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }: { pageParam: string | null }) => app.read<T>(pageParam ? withCursor(path(), pageParam) : path()),
    getNextPageParam: (last: T) => last.next ?? undefined,
    enabled: !!app.me,
  }), () => app.cache);
  return {
    get pages() { return q.data?.pages; },
    get error() { return message(q.error); },
    get more() { return q.hasNextPage ? () => { void q.fetchNextPage(); } : undefined; },
    get busy() { return q.isFetchingNextPage; },
  };
}

/**
 * The pages of a list after one already shown (W2.21), as a node's older versions, or an element's
 * older questions, whose first page comes with the node: `first` is that page's next. Nothing is
 * read until `more` is asked.
 */
export function more<T extends WebPaged>(path: () => string, first: () => string | null | undefined) {
  let asked = $state(false);
  const q = createInfiniteQuery(() => ({
    queryKey: [...app.key(path()), 'after', first() ?? ''],
    initialPageParam: first() ?? '',
    queryFn: ({ pageParam }: { pageParam: string }) => app.read<T>(withCursor(path(), pageParam)),
    getNextPageParam: (last: T) => last.next ?? undefined,
    enabled: !!app.me && asked && !!first(),
  }), () => app.cache);
  const pages = $derived(asked && q.data ? q.data.pages : []);
  return {
    get pages() { return pages; },
    get error() { return message(q.error); },
    get more() {
      if (!asked) return first() ? () => { asked = true; } : undefined;
      return q.hasNextPage ? () => { void q.fetchNextPage(); } : undefined;
    },
    get busy() { return q.isFetching && (!q.data || q.isFetchingNextPage); },
  };
}
