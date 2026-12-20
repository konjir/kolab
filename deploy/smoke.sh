#!/usr/bin/env bash
# Checks that deployed konnect answers (W2.23): .github/workflows/deploy.yml runs it after each
# apply, and anyone can run it by hand. It needs no token and sends none. Give it the public host,
# then any legacy host the server still answers its API on:
#
#   deploy/smoke.sh https://konnect.konjir.com https://kolab.konjir.com
#
# For each:
# - /healthz answers 200 "ok", which needs the server, its database and Caddy. A fresh environment
#   waits for DNS and its first certificate, so it retries for up to SMOKE_WAIT seconds (default
#   600), for all the hosts together.
# - /mcp, asked to initialize with no token, answers 401 with a WWW-Authenticate header naming its
#   protected-resource metadata (RFC 9728): the server's MCP endpoint itself, not a page in front of
#   it (nor, on a legacy host, a redirect to the public one).
# - On each legacy host (every one after the first), a web page, /, answers with a redirect to the
#   public host (KONJIR_LEGACY_HOSTS).
set -euo pipefail
fail() { echo "smoke: $*" >&2; exit 1; }
[ $# -ge 1 ] || fail "usage: smoke.sh <https://host> [<https://legacy host> …]"
deadline=$((SECONDS + ${SMOKE_WAIT:-600}))
public=""

for site in "$@"; do
  site=${site%/}
  [[ "$site" =~ ^https://[a-z0-9.-]+$ ]] || fail "$site is not https://<host>"

  while :; do
    body=$(curl -sS --max-time 10 "$site/healthz" 2>/dev/null) && [ "$body" = ok ] && break
    [ "$SECONDS" -lt "$deadline" ] || fail "$site/healthz didn't answer ok within ${SMOKE_WAIT:-600} s (last answer: ${body:-none})"
    sleep 10
  done
  echo "smoke: $site/healthz answers ok"

  headers=$(curl -sS --max-time 10 -o /dev/null -D - -X POST "$site/mcp" \
    -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
    --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"konjir-smoke","version":"1"}}}') \
    || fail "$site/mcp didn't answer"
  status=$(printf '%s\n' "$headers" | awk 'toupper($1) ~ /^HTTP\// { code = $2 } END { print code }')
  [ "$status" = 401 ] || fail "$site/mcp answered $status to a request with no token, not 401"
  printf '%s\n' "$headers" | grep -qiE '^www-authenticate:.*resource_metadata=' \
    || fail "$site/mcp's 401 names no protected-resource metadata (WWW-Authenticate)"
  echo "smoke: $site/mcp asks for a token, as it should"

  if [ -z "$public" ]; then public=$site; continue; fi
  headers=$(curl -sS --max-time 10 -o /dev/null -D - "$site/") || fail "$site/ didn't answer"
  status=$(printf '%s\n' "$headers" | awk 'toupper($1) ~ /^HTTP\// { code = $2 } END { print code }')
  location=$(printf '%s\n' "$headers" | tr -d '\r' | awk 'tolower($1) == "location:" { print $2 }' | tail -n 1)
  [[ "$status" =~ ^30[1278]$ ]] && [[ "$location" == "$public/"* || "$location" == "$public" ]] \
    || fail "$site/ answered $status${location:+ to $location}, not a redirect to $public"
  echo "smoke: $site/ redirects to $public, as a legacy host should"
done
