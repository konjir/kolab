import type { PageLoad } from './$types';

/** How many times this page's data has been loaded in this tab: a link to the page itself reloads it (Kit 3). A test hook, on the page as data-loads. */
let loads = 0;

/** The conversation's address; its messages are konnect's, read by the page through TanStack Query. */
export const load: PageLoad = ({ params, url }) => ({
  kind: params.kind,
  name: params.name,
  message: url.searchParams.get('message'),
  loads: ++loads,
});
