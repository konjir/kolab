// konnect.konjir.com's viewer-request function (deploy/terraform/modules/konnect-web). The app is
// one page that routes every address itself, so a path that isn't a file of the build is answered
// with index.html. The build's files are what is under /_expo/ and /assets/, and the few at the
// root that have an extension (index.html, favicon.ico, metadata.json): a screen's address has
// neither, except a name with a dot in it (/c/channel/v1.2), which is under a screen's own prefix.
// A file of the build that isn't there stays missing: the page is never served as a script.
// apps/konnect-mobile/scripts/web-serve.mjs does the same on this machine.
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  var file = uri.indexOf('/_expo/') === 0 || uri.indexOf('/assets/') === 0 || /^\/[^\/]+\.[a-z0-9]+$/.test(uri);
  if (!file) {
    request.uri = '/index.html';
    return request;
  }
  // S3 reads a + in a path as a space; Expo names a route's file after it (+not-found-<hash>.js).
  request.uri = uri.replace(/\+/g, '%2B');
  return request;
}
