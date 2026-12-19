#!/usr/bin/env bash
# Reads konnect's database with SQL, read-only, from your terminal (deploy/aws/README.md, "Reading the
# database"). The database takes connections only from konnect's task, inside the stack's network,
# so this runs the SQL there: a one-off task from the same image, with the same network, security
# group and database secret as konnect's own task, that runs it in a read-only transaction and exits.
#
#   deploy/aws/scripts/db-query.sh --profile <aws profile> --region <region> [--stack-name konnect] \
#     (--sql "select …" | --file query.sql)
#
# What it does, in order:
#   1. finds the stack's cluster, service and log group (its outputs), and the service's task
#      definition and network;
#   2. registers a temporary task definition, <stack>-db-query, a copy of the service's with only its
#      command changed (and no health check or port), and runs it once;
#   3. prints each statement's rows as JSON, as the task logged them, then deletes that log stream,
#      so the rows don't stay in CloudWatch, and deletes the temporary task definition.
# Every statement runs in one read-only transaction (`begin read only`), so anything that writes is
# refused by PostgreSQL and changes nothing. It doesn't touch the running service. Statements are
# separated by a line holding only `;;` (a semicolon alone can't split SQL safely).
# Needs the AWS CLI v2 and python3. Costs a few seconds of Fargate.
set -euo pipefail

profile='' region='' stack=konnect sql='' file=''
usage() { sed -n '2,20p' "$0"; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --profile) profile=$2; shift 2 ;;
    --region) region=$2; shift 2 ;;
    --stack-name) stack=$2; shift 2 ;;
    --sql) sql=$2; shift 2 ;;
    --file) file=$2; shift 2 ;;
    -h|--help) usage ;;
    *) echo "db-query.sh: unknown option $1" >&2; usage ;;
  esac
done
[ -n "$region" ] || { echo "db-query.sh: --region is needed" >&2; usage; }
[ -n "$sql" ] || [ -n "$file" ] || { echo "db-query.sh: give --sql or --file" >&2; usage; }
[ -z "$file" ] || sql=$(cat "$file")
[ -z "$profile" ] || export AWS_PROFILE="$profile"
export AWS_REGION="$region" AWS_DEFAULT_REGION="$region"

out() { aws cloudformation describe-stacks --stack-name "$stack" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
cluster=$(out ClusterName) service=$(out ServiceName) logs=$(out LogGroup)
[ -n "$cluster" ] && [ "$cluster" != None ] || { echo "db-query.sh: no stack $stack with a ClusterName output in $region" >&2; exit 1; }
taskdef=$(aws ecs describe-services --cluster "$cluster" --services "$service" --query 'services[0].taskDefinition' --output text)
network=$(aws ecs describe-services --cluster "$cluster" --services "$service" --query 'services[0].networkConfiguration' --output json)

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
# The script the task runs: the database's URL from the parts the task is given (as the image's
# entry makes it), then each statement in one read-only transaction.
cat > "$work/query.mjs" <<'EOF'
import { createRequire } from 'node:module';
const pg = createRequire('/app/')('pg');
const e = process.env, enc = encodeURIComponent;
const q = new URLSearchParams();
if (e.KONJIR_DATABASE_SSLMODE) q.set('sslmode', e.KONJIR_DATABASE_SSLMODE);
if (e.KONJIR_DATABASE_SSLROOTCERT) q.set('sslrootcert', e.KONJIR_DATABASE_SSLROOTCERT);
const url = e.KONJIR_DATABASE_URL || `postgres://${enc(e.KONJIR_DATABASE_USER)}:${enc(e.KONJIR_DATABASE_PASSWORD)}@${e.KONJIR_DATABASE_HOST}:${e.KONJIR_DATABASE_PORT || 5432}/${enc(e.KONJIR_DATABASE_NAME || 'konnect')}${q.size ? `?${q}` : ''}`;
const statements = Buffer.from(e.DB_QUERY_SQL, 'base64').toString('utf8').split(/^\s*;;\s*$/m).map((s) => s.trim()).filter(Boolean);
const c = new pg.Client(url);
await c.connect();
await c.query('begin read only');
for (const [i, sql] of statements.entries()) {
  try { const r = await c.query(sql); console.log(`### ${i + 1} ${JSON.stringify(r.rows ?? [])}`); }
  catch (x) { console.log(`### ${i + 1} ERROR ${x.message}`); break; }
}
await c.query('rollback');
await c.end();
EOF

python3 - "$work" "$taskdef" "$stack" <<'PY' > "$work/taskdef.json"
import base64, json, subprocess, sys
work, arn, stack = sys.argv[1:4]
t = json.loads(subprocess.check_output(['aws', 'ecs', 'describe-task-definition', '--task-definition', arn, '--query', 'taskDefinition', '--output', 'json']))
c = t['containerDefinitions'][0]
script = base64.b64encode(open(f'{work}/query.mjs', 'rb').read()).decode()
c['entryPoint'] = ['sh', '-c']
c['command'] = [f'echo {script} | base64 -d > /tmp/query.mjs && exec node /tmp/query.mjs']
for k in ('healthCheck', 'portMappings'): c.pop(k, None)
out = {k: t[k] for k in ('executionRoleArn', 'taskRoleArn', 'networkMode', 'requiresCompatibilities', 'cpu', 'memory', 'runtimePlatform') if k in t}
out.update(family=f'{stack}-db-query', containerDefinitions=[c])
print(json.dumps(out))
PY
container=$(python3 -c 'import json,sys; c=json.load(open(sys.argv[1]))["containerDefinitions"][0]; print(c["name"]); print(c["logConfiguration"]["options"]["awslogs-stream-prefix"])' "$work/taskdef.json")
name=$(sed -n 1p <<<"$container") prefix=$(sed -n 2p <<<"$container")

temp=$(aws ecs register-task-definition --cli-input-json "file://$work/taskdef.json" --query 'taskDefinition.taskDefinitionArn' --output text)
cleanup() {
  aws ecs deregister-task-definition --task-definition "$temp" >/dev/null 2>&1 || true
  aws ecs delete-task-definitions --task-definitions "$temp" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

overrides=$(python3 -c 'import base64,json,sys; print(json.dumps({"containerOverrides":[{"name":sys.argv[1],"environment":[{"name":"DB_QUERY_SQL","value":base64.b64encode(sys.argv[2].encode()).decode()}]}]}))' "$name" "$sql")
task=$(aws ecs run-task --cluster "$cluster" --task-definition "$temp" --launch-type FARGATE \
  --network-configuration "$(python3 -c 'import json,sys; print(json.dumps(json.loads(sys.argv[1])))' "$network")" \
  --overrides "$overrides" --started-by db-query --query 'tasks[0].taskArn' --output text)
echo "running $task (read-only)…" >&2
aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task"
id=${task##*/}
stream="$prefix/$name/$id"
code=$(aws ecs describe-tasks --cluster "$cluster" --tasks "$task" --query 'tasks[0].containers[0].exitCode' --output text)
aws logs get-log-events --log-group-name "$logs" --log-stream-name "$stream" --start-from-head --query 'events[].message' --output text 2>/dev/null | tr '\t' '\n' || true
aws logs delete-log-stream --log-group-name "$logs" --log-stream-name "$stream" >/dev/null 2>&1 || true
[ "$code" = 0 ] || { echo "db-query.sh: the task exited with $code" >&2; exit 1; }
