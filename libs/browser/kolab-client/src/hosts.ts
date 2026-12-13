/**
 * Where each app finds the other. Kolab's server serves Kolab's web app on its public host
 * (KONJIR_PUBLIC_HOST, `kolab.<domain>`) and konnect on KONJIR_KONNECT_HOST (`konnect.<domain>`),
 * by the request's host, and tells each page where the other is as it serves it, in a
 * `<meta name="konjir-kolab">` or `<meta name="konjir-konnect">` (apps/server/src/web/static.ts),
 * so a self-hosted stack's hosts may be named anything (kolabHere, konnectHere). Without it (a page
 * not served by Kolab), they are paired by their first label, on the same port and scheme.
 */
const swapFirstLabel = (origin: string, from: string, to: string): string | undefined => {
  const u = new URL(origin);
  const [first, ...rest] = u.hostname.split('.');
  if (first !== from || !rest.length) return undefined;
  u.hostname = [to, ...rest].join('.');
  return u.origin;
};

/** Kolab's origin, seen from konnect's (`https://konnect.konjir.com` → `https://kolab.konjir.com`). */
export const kolabOrigin = (konnectOrigin: string) => swapFirstLabel(konnectOrigin, 'konnect', 'kolab');
/** konnect's origin, seen from Kolab's. */
export const konnectOrigin = (kolabOrigin: string) => swapFirstLabel(kolabOrigin, 'kolab', 'konnect');

/** What the server told the page, in `<meta name="…" content="…">`: an http(s) origin, or nothing. */
export function toldOrigin(name: 'konjir-kolab' | 'konjir-konnect', doc: Pick<Document, 'querySelector'> | undefined = globalThis.document): string | undefined {
  const v = doc?.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? undefined;
  if (!v) return undefined;
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === v ? v : undefined;
  } catch { return undefined; }
}

/** Kolab's origin, from konnect's page: as the server said, or paired with konnect's. */
export const kolabHere = (here: string = globalThis.location?.origin, doc?: Pick<Document, 'querySelector'>) => toldOrigin('konjir-kolab', doc) ?? kolabOrigin(here);
/** konnect's origin, from Kolab's page: as the server said, or paired with Kolab's. */
export const konnectHere = (here: string = globalThis.location?.origin, doc?: Pick<Document, 'querySelector'>) => toldOrigin('konjir-konnect', doc) ?? konnectOrigin(here);
