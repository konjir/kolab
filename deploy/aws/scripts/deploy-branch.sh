#!/usr/bin/env bash
# Deploys konnect's stack (deploy/aws) into an AWS account, with an image built from this checkout
# and pushed to that account's own ECR: the first install, before any image is published
# (docs/plans/konnect-pwa-self-hosting.md, part 5; deploy/aws/README.md has the steps around it).
#
#   deploy/aws/scripts/deploy-branch.sh --profile <aws profile> --region <region> --domain <domain> \
#     [--hosted-zone-id Z…] [--github-client-id Iv1.…] [--initial-admin <GitHub username>] \
#     [--alarm-email you@example.com] [--stack-name konnect] [--konnect-host h] \
#     [--artifact-bucket <name>] [--artifact-kms-key <kms key arn>] \
#     [--arch arm64|amd64] [--parameter Key=Value]… [--image <uri>] [--dry-run] [--yes]
#
# The GitHub OAuth app's client secret is read from KONJIR_GITHUB_CLIENT_SECRET, or asked for
# without echo; never from the command line, where it would be kept in the shell's history. On an
# update, a parameter not given keeps its value (cdk deploy's --previous-parameters), the secret too.
#
# What it does, in order, saying each step:
#   1. checks the checkout is committed (the image is tagged with its commit), and who the profile is;
#   2. makes the ECR repository `konnect` if it isn't there (scanned on push, tags immutable);
#   3. builds deploy/image/Dockerfile for the task's platform and pushes it, unless that tag is there
#      already (--image takes one built elsewhere instead);
#   4. synthesizes the stack with that image, and checks the template stands alone (no assets);
#   5. runs cdk deploy with the CLI's own credentials, which shows the IAM and security group
#      changes and asks before making them (--yes doesn't ask). --dry-run stops before 2 and
#      prints what it would do.
# It changes nothing but that repository, its image and that stack.
set -euo pipefail
ROOT=$(cd -P "$(dirname "$0")/../../.." && pwd -P)
HERE="$ROOT/deploy/aws"

profile='' region='' domain='' zone='' github_id='' admin='' email='' stack=konnect konnect_host='' artifact_bucket='' artifact_key='' arch=arm64 image='' dry=0 yes=0
extra=()
usage() { sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --profile) profile=$2; shift 2 ;;
    --region) region=$2; shift 2 ;;
    --domain) domain=$2; shift 2 ;;
    --hosted-zone-id) zone=$2; shift 2 ;;
    --github-client-id) github_id=$2; shift 2 ;;
    --initial-admin) admin=$2; shift 2 ;;
    --alarm-email) email=$2; shift 2 ;;
    --stack-name) stack=$2; shift 2 ;;
    --konnect-host) konnect_host=$2; shift 2 ;;
    --artifact-bucket) artifact_bucket=$2; shift 2 ;;
    --artifact-kms-key) artifact_key=$2; shift 2 ;;
    --arch) arch=$2; shift 2 ;;
    --image) image=$2; shift 2 ;;
    --parameter) extra+=("$2"); shift 2 ;;
    --dry-run) dry=1; shift ;;
    --yes) yes=1; shift ;;
    -h|--help) usage ;;
    *) echo "deploy-branch.sh: unknown $1" >&2; usage ;;
  esac
done
[ -n "$profile" ] && [ -n "$region" ] && [ -n "$domain" ] || { echo "deploy-branch.sh: --profile, --region and --domain are needed" >&2; usage; }
case "$arch" in arm64) cpu=ARM64 ;; amd64) cpu=X86_64 ;; *) echo "deploy-branch.sh: --arch is arm64 or amd64" >&2; exit 2 ;; esac
say() { printf '\n== %s\n' "$*"; }
export AWS_PROFILE="$profile" AWS_REGION="$region" AWS_DEFAULT_REGION="$region" CDK_DISABLE_CLI_TELEMETRY=true

say "1. The checkout and the account"
cd "$ROOT"
if [ -z "$image" ] && [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "deploy-branch.sh: commit first: the image is tagged with the commit it is built from" >&2; exit 1
fi
commit=$(git rev-parse --short=12 HEAD)
echo "branch $(git rev-parse --abbrev-ref HEAD), commit $commit"
account=$(aws sts get-caller-identity --query Account --output text)
echo "profile $profile is account $account, region $region"
repo="$account.dkr.ecr.$region.amazonaws.com/konnect"
image=${image:-$repo:$commit-$arch}
echo "image $image ($arch), stack $stack"

params=(--parameters "DomainName=$domain" --parameters "CpuArchitecture=$cpu" --parameters "ImageUri=$image")
[ -n "$zone" ] && params+=(--parameters "HostedZoneId=$zone")
[ -n "$github_id" ] && params+=(--parameters "GitHubClientId=$github_id")
[ -n "$admin" ] && params+=(--parameters "InitialAdmin=$admin")
[ -n "$email" ] && params+=(--parameters "AlarmEmail=$email")
[ -n "$konnect_host" ] && params+=(--parameters "KonnectHost=$konnect_host")
[ -n "$artifact_bucket" ] && params+=(--parameters "ArtifactBucketName=$artifact_bucket")
[ -n "$artifact_key" ] && params+=(--parameters "ArtifactKmsKeyArn=$artifact_key")
for p in ${extra[@]+"${extra[@]}"}; do params+=(--parameters "$p"); done
first=1
if aws cloudformation describe-stacks --stack-name "$stack" >/dev/null 2>&1; then first=0; fi
if [ "$first" = 1 ]; then
  [ -n "$github_id" ] || { echo "deploy-branch.sh: a new stack needs --github-client-id" >&2; exit 1; }
  echo "the stack $stack is new"
else
  echo "the stack $stack exists: parameters not given keep their values"
fi

if [ "$dry" = 1 ]; then
  say "Dry run: nothing changed. It would push $image and deploy $stack with:"
  for p in "${params[@]}"; do [ "$p" = --parameters ] || echo "  $p"; done
  exit 0
fi

secret_param=()
if [ -n "${KONJIR_GITHUB_CLIENT_SECRET:-}" ]; then
  secret_param=(--parameters "GitHubClientSecret=$KONJIR_GITHUB_CLIENT_SECRET")
elif [ "$first" = 1 ]; then
  read -r -s -p "The GitHub OAuth app's client secret: " secret; echo
  [ -n "$secret" ] || { echo "deploy-branch.sh: a new stack needs the client secret" >&2; exit 1; }
  secret_param=(--parameters "GitHubClientSecret=$secret")
fi

if [[ "$image" == "$repo:"* ]]; then
  say "2. The ECR repository konnect"
  if ! aws ecr describe-repositories --repository-names konnect >/dev/null 2>&1; then
    aws ecr create-repository --repository-name konnect --image-tag-mutability IMMUTABLE \
      --image-scanning-configuration scanOnPush=true --encryption-configuration encryptionType=AES256 >/dev/null
    echo "made $repo"
  else
    echo "$repo is there"
  fi
  say "3. The image"
  if aws ecr describe-images --repository-name konnect --image-ids imageTag="${image##*:}" >/dev/null 2>&1; then
    echo "$image is there already"
  else
    if command -v container >/dev/null 2>&1; then
      # Apple's container (macOS): builds with its own BuildKit, then pushes as a separate step.
      aws ecr get-login-password | container registry login --username AWS --password-stdin "${repo%/konnect}"
      container build -f deploy/image/Dockerfile --platform "linux/$arch" \
        --build-arg VERSION="$commit" --build-arg REVISION="$(git rev-parse HEAD)" \
        -t "$image" .
      # container pushes the platform's manifest, then an index under the same tag, which ECR's
      # immutable tags refuse: the image is there all the same, as a single-platform manifest.
      if ! container image push "$image"; then
        aws ecr describe-images --repository-name konnect --image-ids imageTag="${image##*:}" >/dev/null 2>&1 \
          || { echo "deploy-branch.sh: the image didn't reach $repo" >&2; exit 1; }
        echo "$image is there (ECR kept the platform's manifest and refused the index under the same tag)"
      fi
    else
      aws ecr get-login-password | docker login --username AWS --password-stdin "${repo%/konnect}"
      docker buildx build -f deploy/image/Dockerfile --platform "linux/$arch" \
        --build-arg VERSION="$commit" --build-arg REVISION="$(git rev-parse HEAD)" \
        --provenance=false -t "$image" --push .
    fi
  fi
fi

say "4. The template"
cd "$HERE"
rm -rf cdk.out
npx cdk synth --quiet --no-notices -c image="$image" -c stackName="$stack"
node -e '
  const m = require("./cdk.out/manifest.json");
  const bad = Object.entries(m.artifacts).filter(([, a]) => a.type === "cdk:asset-manifest" || a.properties?.assumeRoleArn || a.properties?.requiresBootstrapStackVersion);
  if (bad.length) { console.error("the template wants a bootstrap: " + bad.map(([k]) => k).join(", ")); process.exit(1); }
  const t = require("./cdk.out/Konnect.template.json");
  console.log(`${Object.keys(t.Resources).length} resources, ${JSON.stringify(t).length} bytes, no assets, no bootstrap`);
'

say "5. Deploy"
approve=()
[ "$yes" = 1 ] && approve=(--require-approval never)
npx cdk deploy --app cdk.out --no-notices --previous-parameters ${approve[@]+"${approve[@]}"} \
  "${params[@]}" ${secret_param[@]+"${secret_param[@]}"} Konnect
aws cloudformation describe-stacks --stack-name "$stack" --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
