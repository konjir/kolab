/** Kolab's web pages, at the root of its host, in the path now rather than the fragment (apps/web's #/…). */
export const PAGES = [
  { href: '/', label: 'Access' },
  { href: '/people', label: 'People' },
  { href: '/organizations', label: 'Organizations' },
  { href: '/invitations', label: 'Invitations' },
] as const;

/** The server's own paths, which no page of Kolab's may take (apps/server/src/web/static.ts's OWN). */
export const SERVER_PATHS = ['api', 'mcp', 'healthz', 'oauth', '.well-known'] as const;

/** Whether a page's address keeps clear of the server's. */
export const clearOfServer = (href: string) => !SERVER_PATHS.includes(href.split('/')[1]?.toLowerCase() as (typeof SERVER_PATHS)[number]);
