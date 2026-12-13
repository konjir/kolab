#!/usr/bin/env bash
# Kolab's image, run and checked as the stack runs it (docs/plans/konnect-pwa-self-hosting.md, part 5).
#
#   deploy/image/smoke.sh docker [image]   build the image (unless given one), start Postgres 18 and
#                                          the image beside it, check it, and remove both
#   deploy/image/smoke.sh check <port>     check a Kolab already listening on 127.0.0.1:<port>, started
#                                          with the settings below (KONJIR_PUBLIC_HOST and the rest)
#
# The checks, each as a browser or client reaches it through the load balancer, by host:
#   - /healthz answers ok whatever the Host (the load balancer's health check asks by the task's address);
#   - konnect's host serves konnect (its page told where Kolab is, its manifest), and nothing of the server's;
#   - Kolab's host serves Kolab's app, and its sign-in leads to GitHub with Kolab's callback;
#   - /mcp challenges a caller without a token with its OAuth metadata, and answers the admin token;
#   - with Postgres, the migrations ran: the schema is there.
# Needs curl; `docker` needs Docker with buildx.
set -euo pipefail
cd "$(dirname "$0")/../.."

KOLAB_HOST=kolab.smoke.test
KONNECT_HOST=konnect.smoke.test
ADMIN_TOKEN=smoke-admin-token-0123456789abcdefghijklmnopqrstuv
GITHUB_ID=Iv1.smoke0000000000

fail() { echo "smoke: FAIL: $*" >&2; exit 1; }
ok() { echo "smoke: ok: $*"; }

check() {
  local port=$1 base="http://127.0.0.1:$1" body code loc
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "$base/healthz" 2>/dev/null && break; sleep 1; done
  body=$(curl -fsS -H 'Host: 10.0.1.23:7420' "$base/healthz") || fail "/healthz by the task's address"
  [ "$body" = ok ] || fail "/healthz said $body"
  ok "/healthz answers ok, asked by the task's address as the load balancer asks"

  body=$(curl -fsS -H "Host: $KONNECT_HOST" "$base/") || fail "konnect's page"
  grep -q '<meta name="konjir-kolab" content="https://'"$KOLAB_HOST"'"' <<<"$body" || fail "konnect's page isn't told where Kolab is"
  grep -q 'manifest' <<<"$body" || fail "konnect's page names no manifest"
  curl -fsS -H "Host: $KONNECT_HOST" "$base/manifest.webmanifest" | grep -q '"start_url"' || fail "konnect's manifest"
  code=$(curl -sS -o /dev/null -w '%{http_code}' -H "Host: $KONNECT_HOST" "$base/some-team/general") || true
  [ "$code" = 200 ] || fail "konnect's own route, $code"
  body=$(curl -sS -H "Host: $KONNECT_HOST" "$base/healthz")
  [ "$body" != ok ] || fail "konnect's host answered the server's /healthz"
  ok "konnect's host serves konnect (its page, manifest and routes), told Kolab is https://$KOLAB_HOST, and nothing of the server's"

  body=$(curl -fsS -H "Host: $KOLAB_HOST" "$base/") || fail "Kolab's page"
  grep -q '<meta name="konjir-konnect" content="https://'"$KONNECT_HOST"'"' <<<"$body" || fail "Kolab's page isn't told where konnect is"
  ok "Kolab's host serves Kolab's app, told konnect is https://$KONNECT_HOST"

  # Kolab's web sign-in: its start, then Kolab's authorization server, which sends the browser to GitHub.
  # A redirect within Kolab, absolute or not (curl resolves a relative one against the address asked), as a path.
  local_path() { local p=${1#https://$KOLAB_HOST}; echo "${p#$base}"; }
  loc=$(curl -sS -o /dev/null -w '%{redirect_url}' -H "Host: $KOLAB_HOST" "$base/api/session/oauth/start")
  [[ "$(local_path "$loc")" == /oauth/authorize?* ]] || fail "the sign-in's start led to $loc"
  [[ "$loc" == *"redirect_uri=https%3A%2F%2F$KOLAB_HOST%2Fapi%2Fsession%2Foauth%2Fcallback"* ]] || fail "the web sign-in comes back to somewhere else: $loc"
  loc=$(curl -sS -o /dev/null -w '%{redirect_url}' -H "Host: $KOLAB_HOST" "$base$(local_path "$loc")")
  if [[ "$loc" != https://github.com/login/oauth/authorize?* ]]; then
    # Several providers, or a page first: Kolab's sign-in page, which links to GitHub.
    body=$(curl -fsS -H "Host: $KOLAB_HOST" "$base$(local_path "$loc")")
    loc=$(grep -o 'https://github.com/login/oauth/authorize?[^"]*' <<<"$body" | head -1 | sed 's/&amp;/\&/g')
    [ -n "$loc" ] || fail "the sign-in leads nowhere near GitHub"
  fi
  [[ "$loc" == *"client_id=$GITHUB_ID"* ]] || fail "GitHub isn't asked for the OAuth app $GITHUB_ID: $loc"
  [[ "$loc" == *"redirect_uri=https%3A%2F%2F$KOLAB_HOST%2Foauth%2Fcallback%2Fgithub"* ]] || fail "GitHub's callback isn't https://$KOLAB_HOST/oauth/callback/github: $loc"
  ok "the sign-in leads to GitHub, for the OAuth app $GITHUB_ID, with the callback https://$KOLAB_HOST/oauth/callback/github"

  local init='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}'
  local hdr; hdr=$(curl -sS -o /dev/null -D - -H "Host: $KOLAB_HOST" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' --data "$init" "$base/mcp")
  grep -q '^HTTP/1.1 401' <<<"$hdr" || fail "/mcp without a token: $(head -1 <<<"$hdr")"
  grep -qi "www-authenticate: Bearer .*resource_metadata=\"https://$KOLAB_HOST/.well-known/oauth-protected-resource/mcp\"" <<<"$hdr" || fail "/mcp's challenge names no metadata"
  curl -fsS -H "Host: $KOLAB_HOST" "$base/.well-known/oauth-authorization-server" | grep -q "\"issuer\":\"https://$KOLAB_HOST\"" || fail "the authorization server's metadata"
  body=$(curl -fsS -H "Host: $KOLAB_HOST" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H "authorization: Bearer $ADMIN_TOKEN" --data "$init" "$base/mcp") || fail "/mcp with the admin token"
  grep -q '"serverInfo"' <<<"$body" || fail "/mcp's initialize: $body"
  body=$(curl -fsS -H "Host: $KOLAB_HOST" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -H 'mcp-protocol-version: 2025-06-18' -H "authorization: Bearer $ADMIN_TOKEN" \
    --data '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"konjir_admin_list_admins","arguments":{}}}' "$base/mcp") || fail "/mcp's admin verb"
  grep -q 'break_glass' <<<"$body" || fail "konjir_admin_list_admins: $body"
  ok "/mcp challenges a caller with no token with Kolab's OAuth metadata, and runs an admin verb for the admin token"
}

case "${1:-}" in
  check) check "${2:?the port Kolab listens on}" ;;
  docker)
    command -v docker >/dev/null || fail "no docker here"
    image=${2:-}
    if [ -z "$image" ]; then
      image=kolab:smoke
      docker buildx build -f deploy/image/Dockerfile --load -t "$image" .
    fi
    net=kolab-smoke-$$
    docker network create "$net" >/dev/null
    cleanup() { docker rm -f "$net-db" "$net-kolab" >/dev/null 2>&1 || true; docker network rm "$net" >/dev/null 2>&1 || true; }
    trap cleanup EXIT
    docker run -d --name "$net-db" --network "$net" -e POSTGRES_USER=kolab -e POSTGRES_PASSWORD='p@ss:w/rd?#1' -e POSTGRES_DB=kolab postgres:18 >/dev/null
    for _ in $(seq 1 60); do docker exec "$net-db" pg_isready -U kolab -d kolab >/dev/null 2>&1 && break; sleep 1; done
    # The database in parts, its password full of punctuation, as the stack gives it from RDS's secret.
    docker run -d --name "$net-kolab" --network "$net" -p 127.0.0.1::7420 \
      -e KONJIR_DATABASE_HOST="$net-db" -e KONJIR_DATABASE_USER=kolab -e KONJIR_DATABASE_PASSWORD='p@ss:w/rd?#1' -e KONJIR_DATABASE_NAME=kolab \
      -e KONJIR_PUBLIC_HOST=$KOLAB_HOST -e KONJIR_KONNECT_HOST=$KONNECT_HOST -e KONJIR_TRUST_PROXY=on \
      -e KONJIR_ADMIN_TOKEN=$ADMIN_TOKEN -e KONJIR_GITHUB_CLIENT_ID=$GITHUB_ID -e KONJIR_GITHUB_CLIENT_SECRET=smoke-secret \
      -e KONJIR_INITIAL_ADMIN=smoke-admin "$image" >/dev/null
    port=$(docker port "$net-kolab" 7420/tcp | head -1 | sed 's/.*://')
    check "$port" || { docker logs "$net-kolab" | tail -40; exit 1; }
    [ "$(docker exec "$net-kolab" id -u)" != 0 ] || fail "the image runs as root"
    ok "it runs as $(docker exec "$net-kolab" id -un), not root"
    docker exec "$net-db" psql -U kolab -d kolab -tAc "select count(*) from konjir_admin" >/dev/null || fail "the migrations didn't run"
    ok "the migrations ran on Postgres 18 at start"
    for _ in $(seq 1 90); do [ "$(docker inspect -f '{{.State.Health.Status}}' "$net-kolab")" = healthy ] && break; sleep 2; done
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$net-kolab")" = healthy ] || fail "the image's health check"
    ok "the image's own health check passes"
    docker exec "$net-kolab" konnect-server --version >/dev/null || fail "konnect-server in the image"
    ok "konnect-server runs in the image"
    ;;
  *) sed -n '2,16p' "$0"; exit 2 ;;
esac
