#!/usr/bin/env bash
# Checks konnect's web interface as it is served (docs/plans/konnect-web.md), after a deploy:
#
#   deploy/smoke-konnect-web.sh https://konnect.konjir.com
#
# - the page, at / and at a screen's address, as HTML that is never cached, under a
#   Content-Security-Policy that lets scripts from its own origin only
# - every file the build lists (build.json), by the name a browser asks for it with (a + and
#   brackets as they are), answered 200 with its own type: a script never as HTML
# - a file of the build that isn't there, answered 404
set -euo pipefail
base="${1:?usage: smoke-konnect-web.sh <origin>}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail() { echo "::error::konnect's web interface: $*"; exit 1; }
# Status, content type and the headers of one GET; the body to $tmp/body. A header is read from
# the last answer, should curl have kept an earlier try's too.
get() { curl -sS -g --max-time 30 --retry 3 --retry-all-errors -o "$tmp/body" -D "$tmp/headers" -w '%{http_code} %{content_type}' "$1"; }
header() { tr -d '\r' < "$tmp/headers" | awk -v h="$1" 'BEGIN { IGNORECASE = 1 } tolower($0) ~ "^" tolower(h) ":" { sub(/^[^:]*: */, ""); v = $0 } END { print v }'; }

for path in / /c/channel/general; do
  got=$(get "$base$path")
  [ "$got" = "200 text/html; charset=utf-8" ] || fail "$path answered $got"
  [ "$(header cache-control)" = "no-cache" ] || fail "$path is cached: $(header cache-control)"
  csp=$(header content-security-policy)
  case "$csp" in *"script-src 'self';"*) ;; *) fail "$path has no policy that keeps scripts to its own origin" ;; esac
  case "$csp" in *"connect-src 'self' https://"*) ;; *) fail "$path's policy names no Kolab to connect to" ;; esac
done

got=$(get "$base/build.json")
[ "${got%% *}" = 200 ] || fail "build.json answered $got"
cp "$tmp/body" "$tmp/build.json"
count=0
while IFS= read -r file; do
  got=$(get "$base/$file")
  case "$file" in
    *.js) want="200 text/javascript; charset=utf-8" ;;
    *.css) want="200 text/css; charset=utf-8" ;;
    *) want="200 " ;;
  esac
  case "$got" in "$want"*) ;; *) fail "$file answered $got" ;; esac
  count=$((count + 1))
done < <(jq -r '.files[]' "$tmp/build.json")
[ "$count" -gt 0 ] || fail "build.json lists no files"

got=$(get "$base/_expo/static/js/web/entry-00000000000000000000000000000000.js")
[ "${got%% *}" = 404 ] || fail "a script that isn't there answered $got, not 404"
echo "konnect's web interface at $base: the page, and its build's $count files"
