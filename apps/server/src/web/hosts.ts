/**
 * konnect's host (docs/plans/konnect-pwa-self-hosting.md, part 1): KONJIR_KONNECT_HOST names it
 * (`konnect.<domain>`), beside Kolab's own (KONJIR_PUBLIC_HOST, `kolab.<domain>`). The server picks
 * the app by the request's host: on konnect's, konnect's build answers everything; on any other,
 * Kolab's pages and the server's own routes, as before.
 */

/** A host name as a setting may give it: lowercase labels of letters, digits and -, no port. */
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** KONJIR_KONNECT_HOST, checked: a host name, or nothing when unset or empty. */
export function konnectHostFromEnv(env: Record<string, string | undefined> = process.env): string | undefined {
  const v = env.KONJIR_KONNECT_HOST?.trim().toLowerCase();
  if (!v) return undefined;
  if (!HOST_NAME.test(v)) throw new Error(`KONJIR_KONNECT_HOST is a host name, such as konnect.konjir.com or konnect.localhost, with no scheme, port or path: not ${JSON.stringify(env.KONJIR_KONNECT_HOST)}`);
  return v;
}

/** A request's host name, without its port, lowercase. */
export const hostNameOf = (host: string | undefined): string => {
  const h = (host ?? '').toLowerCase();
  return h.startsWith('[') ? h.slice(0, h.indexOf(']') + 1) : h.split(':')[0];
};

/**
 * Where a local Kolab (no public host) serves its own pages beside konnect's host: `kolab.` in
 * place of konnect's first label (`konnect.localhost` → `kolab.localhost`), so a browser on this
 * machine reaches both apps as two origins of one site. Nothing when konnect's host has one label
 * after its first, or another first label.
 */
export function pairedKolabHost(konnectHost: string): string | undefined {
  const [first, ...rest] = konnectHost.split('.');
  return first === 'konnect' && rest.length ? ['kolab', ...rest].join('.') : undefined;
}

/**
 * Whether `origin` is konnect's, at `konnectHost`: behind a public host, exactly
 * `https://<konnectHost>`; on a local Kolab, http or https on any port of that host name.
 */
export function isKonnectOrigin(origin: string, konnectHost: string, local: boolean): boolean {
  if (!local) return origin === `https://${konnectHost}`;
  let u: URL;
  try { u = new URL(origin); } catch { return false; }
  return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname === konnectHost && origin === u.origin;
}
