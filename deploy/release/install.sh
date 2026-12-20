#!/bin/bash
# Installs this release in place. The instance's konjir-update runs it as root from the
# unpacked release, then switches to the release and restarts the server. It ships with the code,
# so changing how the release installs is a plain terraform apply, not a new instance.
set -euo pipefail
cd -P "$(dirname "$0")/../.."
REL="$PWD"
export HOME=/tmp NX_DAEMON=false NX_NO_CLOUD=true NX_TUI=false
# The caches go inside the release, not in /tmp, which is a tmpfs (memory) and may be noexec.
# Both are removed once the install is done.
export npm_config_cache="$REL/.npm" NX_NATIVE_FILE_CACHE_DIRECTORY="$REL/.nx/native"
# On failure konjir-update stops before switching to this release or pruning old ones. So that
# a failed release doesn't take a rollback slot or show up as the newest release, remove it,
# but only an unpacked release under /opt/konjir/releases, never a checkout. Bash has already
# read the trap, and the script stays readable while open, so removing it from here is safe.
# The exit code stays non-zero.
on_exit() {
  local status=$?
  [ "$status" -eq 0 ] && return
  rm -rf "$REL/node_modules" "$REL/.nx" "$REL/.npm"
  case "$REL" in /opt/konjir/releases/?*) cd / && rm -rf "$REL" ;; esac
}
trap on_exit EXIT
# Only the server's workspaces, @konjir/server and what it depends on, and konnect's web app,
# @konjir/browser-konnect, which the server serves (workspaces.mjs): never the konnect CLI, nor
# the marketing site.
ws_list=$(node deploy/release/workspaces.mjs)
WS=()
ws_flags=()
while IFS= read -r w; do WS+=("$w"); ws_flags+=(--workspace "$w"); done <<< "$ws_list"
[ ${#WS[@]} -gt 0 ] || { echo "install.sh: no workspaces to install" >&2; exit 1; }
# 1. Build: each of those projects' Nx build target compiles it into its dist/ (tsc for the server
#    and its libraries, Vite for the web app). The build needs their dev dependencies (Nx,
#    TypeScript, Vite, SvelteKit); none of them needs its install script.
npm ci --ignore-scripts --include-workspace-root "${ws_flags[@]}" --no-audit --no-fund --loglevel=error
node_modules/.bin/nx run-many -t build -p "${WS[@]}" --skip-nx-cache --output-style=static
rm -rf .nx
# 2. Run: reinstall only their production dependencies, so the release holds no build tools. No
#    install script runs, so no package's code runs as root here: none of them has one the server
#    needs (the release's smoke check, the server answering /healthz, runs on exactly this install).
#    npm ci replaces node_modules and leaves each dist/ in place, the web app's build included.
npm ci --omit=dev --ignore-scripts --include-workspace-root "${ws_flags[@]}" --no-audit --no-fund --loglevel=error
rm -rf .npm
# 3. Observe (P11, D68): ship the server's and Caddy's journal to CloudWatch Logs, where the alarms
#    count it. On anything but the server's instance, it does nothing. A failure only warns: shipping
#    logs never stops a release, or a new instance's first boot; the no-logs alarm says so. The
#    warning goes to this install's output (the SSM association's run, or on a first boot
#    /var/log/konjir-bootstrap.log) and to the instance's journal (journalctl -t konjir-observe).
observe_failed() {
  local line='{"level":"warn","message":"observe.sh failed, so the logs may not reach CloudWatch; the release goes on, and the no-logs alarm fires within 30 minutes","event":"observe_failed"}'
  echo "$line" >&2
  logger -t konjir-observe -p user.warning "$line" 2>/dev/null || true
}
/bin/bash deploy/release/observe.sh || observe_failed
