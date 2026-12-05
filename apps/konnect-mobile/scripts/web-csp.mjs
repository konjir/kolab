// The Content-Security-Policy of konnect's app in a browser, stated once: the Terraform module that
// serves konnect.konjir.com holds the same text (a test holds the two equal), and web-serve.mjs
// sends it locally, so what runs under it here runs under it there.
//
// - Scripts from the page's own origin alone, nothing inline, no eval: no script of anyone else's
//   runs beside the sign-in kept in the page's storage (docs/plans/konnect-web.md).
// - Connections to the page's own origin and to the one Kolab it talks to.
// - Styles: its own files, and inline ones, which react-native-web writes as the app runs.
// - Images: its own, data: (icons the bundle inlines) and GitHub's avatars (src/Avatar.tsx).
// - Never framed, no plugins, no <base>, and forms go nowhere.
export function contentSecurityPolicy(kolabOrigin) {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://avatars.githubusercontent.com https://github.com",
    "font-src 'self'",
    `connect-src 'self' ${kolabOrigin}`,
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}
