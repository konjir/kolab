/**
 * Where the Pins panel is open, in the address (`?pins=<conversation>`): beside whatever is open on
 * a desk, where the artifact viewer's panel goes, and a sheet over it on a phone. In the address,
 * so Back closes it and the conversation it is beside stays as it was.
 */
/** An address, as page.url gives it (its search parameters read only). */
export interface Where { readonly pathname: string; readonly search: string; readonly searchParams: { get(name: string): string | null } }

const PARAM = 'pins';

/** `url` with the Pins panel of `to` open. */
export function pinsHref(url: Where, to: string): string {
  const q = new URLSearchParams(url.search);
  q.set(PARAM, to);
  return `${url.pathname}?${q}`;
}

/** `url` with the Pins panel closed. */
export function pinsClosedHref(url: Where): string {
  const q = new URLSearchParams(url.search);
  q.delete(PARAM);
  const s = q.toString();
  return `${url.pathname}${s ? `?${s}` : ''}`;
}

/** The conversation whose Pins panel is open, from the address: `#name`, or a member. */
export function pinsOf(url: Where): string | undefined {
  const to = url.searchParams.get(PARAM)?.trim();
  return to && to.length <= 120 && /^#?[A-Za-z0-9][A-Za-z0-9._@/-]*$/.test(to) ? to : undefined;
}

/** A conversation's page at a message, keeping the panel open beside it (a desk's): `href` is the app's. */
export function withPins(href: string, to: string): string {
  const [path, search = ''] = href.split('?');
  const q = new URLSearchParams(search);
  q.set(PARAM, to);
  return `${path}?${q}`;
}
