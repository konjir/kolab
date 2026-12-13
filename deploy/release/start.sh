#!/bin/bash
# Starts konnect's server from this release. The instance's konjir-start runs it as the konjir user,
# with /etc/konjir/env, the admin token and the database URL in the environment, and passes --port
# and --data. It ships with the code, so changing how the server starts is a plain terraform apply.
set -euo pipefail
# The physical path: the release is reached through the /opt/konjir/current symlink.
cd -P "$(dirname "$0")/../.."
# Sign-in with GitHub (D55): the OAuth app's client id, which Terraform keeps beside the admin
# token (/konjir/<name>/github-client-id), and its secret, which Lee puts there by hand
# (/konjir/<name>/github-client-secret). Without either, the server runs without GitHub sign-in, and
# says so in one line. This reads them here rather than in the boot script, so adding them
# doesn't change the boot script, which would replace the instance. The secret is never printed.
if [ -n "${AWS_REGION:-}" ] && [ -n "${KONJIR_TOKEN_PARAM:-}" ] && [ -z "${KONJIR_GITHUB_CLIENT_ID:-}" ]; then
  PARAMS="${KONJIR_TOKEN_PARAM%/admin-token}"
  if GITHUB_ID=$(aws ssm get-parameter --region "$AWS_REGION" --name "$PARAMS/github-client-id" \
      --query Parameter.Value --output text 2>/dev/null); then
    if GITHUB_SECRET=$(aws ssm get-parameter --region "$AWS_REGION" --name "$PARAMS/github-client-secret" \
        --with-decryption --query Parameter.Value --output text 2>/dev/null) && [ -n "$GITHUB_SECRET" ]; then
      export KONJIR_GITHUB_CLIENT_ID="$GITHUB_ID" KONJIR_GITHUB_CLIENT_SECRET="$GITHUB_SECRET"
    else
      # One of the server's JSON log lines (P11, D68).
      printf '{"time":"%s","level":"warn","message":"the GitHub OAuth app client id is set but %s/github-client-secret cannot be read; running without GitHub sign-in"}\n' \
        "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$PARAMS" >&2
    fi
    unset GITHUB_SECRET
  fi
fi
# Sign in with Apple beside GitHub (Lee, 2026-11-23): the Services ID, team id and key id, which
# Terraform keeps beside the admin token (/konjir/<name>/apple-signin-services-id, -team-id and
# -key-id), and the key's private key, which Lee puts there by hand as a SecureString
# (/konjir/<name>/apple-signin-private-key). Whatever of them can be read is exported; the server signs
# people in with Apple only when all four are there, and otherwise says in one line that Apple is
# off and runs without it. Read here, not in the boot script, like GitHub's. The key is never printed.
if [ -n "${AWS_REGION:-}" ] && [ -n "${KONJIR_TOKEN_PARAM:-}" ] && [ -z "${KONJIR_APPLE_SERVICES_ID:-}" ]; then
  PARAMS="${KONJIR_TOKEN_PARAM%/admin-token}"
  for pair in SERVICES_ID:services-id TEAM_ID:team-id KEY_ID:key-id; do
    if VALUE=$(aws ssm get-parameter --region "$AWS_REGION" --name "$PARAMS/apple-signin-${pair#*:}" \
        --query Parameter.Value --output text 2>/dev/null) && [ -n "$VALUE" ]; then
      export "KONJIR_APPLE_${pair%%:*}=$VALUE"
    fi
  done
  if APPLE_KEY=$(aws ssm get-parameter --region "$AWS_REGION" --name "$PARAMS/apple-signin-private-key" \
      --with-decryption --query Parameter.Value --output text 2>/dev/null) && [ -n "$APPLE_KEY" ]; then
    export KONJIR_APPLE_PRIVATE_KEY="$APPLE_KEY"
  fi
  unset VALUE APPLE_KEY pair
fi
# Expo's access token, for push notifications to konnect's phone app (S4): the SecureString
# /konjir/<name>/expo-access-token beside the admin token, which Terraform makes as `unset` and Lee
# fills in. Unset, unreadable or missing, the server runs without Expo push and says so in one line of its
# own. Like the GitHub app's, it is read here, not in the boot script. The token is never printed.
if [ -n "${AWS_REGION:-}" ] && [ -n "${KONJIR_TOKEN_PARAM:-}" ] && [ -z "${KONJIR_EXPO_ACCESS_TOKEN:-}" ]; then
  if EXPO_TOKEN=$(aws ssm get-parameter --region "$AWS_REGION" --name "${KONJIR_TOKEN_PARAM%/admin-token}/expo-access-token" \
      --with-decryption --query Parameter.Value --output text 2>/dev/null) && [ -n "$EXPO_TOKEN" ] && [ "$EXPO_TOKEN" != unset ]; then
    export KONJIR_EXPO_ACCESS_TOKEN="$EXPO_TOKEN"
  fi
  unset EXPO_TOKEN
fi
# Plain node on the output install.sh compiled: each package's default export is its dist/.
exec node apps/server/dist/main.js "$@" --quiet
