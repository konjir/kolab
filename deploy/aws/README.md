# konnect in your AWS account

`deploy/aws` is konnect's CloudFormation stack, written in CDK (TypeScript), and
`deploy/image` is the Docker image it runs (docs/plans/konnect-pwa-self-hosting.md, part 5).
One template, with no CDK bootstrap and no assets, makes:

- **konnect's task** on ECS Fargate: one task of the image (the server and konnect's web app), its settings `KONJIR_*` variables, its
  logs in CloudWatch Logs. A deployment starts the new task, sends traffic to it once it is healthy,
  then drains the old one (30 seconds), so an update has no gap in service, unless a migration
  locks a busy table or backfills a large one. For that minute or two two releases share the
  database, which the server allows; a migration keeps the release before it running (README,
  *Changing the schema*). Live streams on the old task are cut as it drains,
  and konnect's clients reconnect to the new one.
- **PostgreSQL 18 on RDS**: encrypted, deletion protection on, 7 days of backups (point-in-time
  restore), the master password managed by RDS in Secrets Manager, a final snapshot kept if the
  stack is deleted or the database replaced. Only the task reaches it, over verified TLS.
- **An Application Load Balancer** with an ACM certificate for one host, `konnect.<domain>`,
  which serves everything: the app, sign-in, `/mcp`, `/api`, push and `/healthz`. HTTPS only (HTTP
  redirects), an hour's idle timeout for live streams, health checks on `/healthz`, and any other
  host answered 404. Internet-facing, or internal.
- **A network**: a new VPC (two public subnets for the load balancer and the task, which has a
  public address instead of a NAT gateway; two subnets with no way out for the database), or your
  own VPC and subnets. The task takes traffic from the load balancer alone.
- **Secrets** in Secrets Manager: the GitHub OAuth app's secret and the break-glass admin token.
- **An S3 bucket for artifacts** (the files a team posts in a conversation), or your own bucket:
  private, TLS only, encrypted, and kept if the stack is deleted. The task reaches only its
  `teams/` prefix.
- **Alarms**, if you give an alarm email (`--alarm-email`; without one, none are made), to an SNS topic emailing you: no healthy task, the load balancer's own 5xx answers,
  konnect's error lines, a dead outbox job, the break-glass token used, someone made an admin, a log
  flood, and the database's CPU and free storage.

## The first install

What you need: an AWS account and a profile for it in the AWS CLI (v2) that may create all of the
above (an administrator's, for the first install); Docker with buildx; Node and this checkout,
with `npm install` run at its top.

1. **Choose the host.** By default konnect is at `konnect.<domain>` (`--konnect-host` names
   another).

2. **The hosted zone** (optional, and the easy way). In Route 53, use the public hosted zone of
   `<domain>`, or make one (Route 53 → Hosted zones → Create hosted zone, `<domain>`, public) and
   give its four NS records to your registrar. Its id (`Z…`) is `--hosted-zone-id`. The stack then
   validates the certificate and points the host at the load balancer by itself. Without a zone,
   the stack waits while you add the certificate's CNAME record at your DNS provider (it is in the
   stack's events, and in ACM, a minute after it starts), and its `DnsRecords` output says which
   CNAME points the host at the load balancer: two records in all.

3. **The GitHub OAuth app.** On GitHub: your organization's (or your own) Settings → Developer
   settings → OAuth Apps → New OAuth App:
   - Application name: konnect
   - Homepage URL: `https://konnect.<domain>`
   - Authorization callback URL: `https://konnect.<domain>/oauth/callback/github` (the stack's
     `GitHubCallbackUrl` output says it too)

   Register it, note its **Client ID**, and generate a **client secret**.

4. **Deploy**, from this checkout (commit first: the image is tagged with the commit):

   ```sh
   export KONJIR_GITHUB_CLIENT_SECRET='<the client secret>'   # or leave it unset, and the script asks
   deploy/aws/scripts/deploy-branch.sh --profile <profile> --region <region> --domain <domain> \
     --hosted-zone-id <Z…> --github-client-id <client id> \
     --initial-admin <your GitHub username> --alarm-email <you@example.com>
   ```

   It says each step as it goes: it checks who the profile is, makes the ECR repository `konnect`
   in that account (scanned on push, tags immutable), builds the image for Graviton (`--arch amd64`
   for x86) and pushes it, synthesizes the template with that image, and runs `cdk deploy`, which
   shows the IAM and security group changes and asks before making them. `--dry-run` stops before
   changing anything. Other parameters go as `--parameter Key=Value` (the list is below). It takes
   15 to 20 minutes, most of it the database; at the end it prints the stack's outputs.

   **Artifacts.** By default the stack makes the bucket artifacts are kept in. To use a bucket of
   your own instead, name it with `--artifact-bucket <name>` (the `ArtifactBucketName` parameter);
   it must be in the stack's region, and the stack uses it as it is. A KMS key is optional:
   `--artifact-kms-key <arn>` (`ArtifactKmsKeyArn`) encrypts the bucket the stack makes with it, or,
   with your own bucket, is the key that bucket is encrypted with, which the task may then use
   through S3 alone. The key's own policy must let the account's roles use it (a key made in the
   console does, by default).

5. **Confirm the alarms' email**, if you gave one: AWS sends a subscription confirmation to the alarm email.

6. **Sign in.** Open `https://konnect.<domain>` (the `KonnectUrl` output) and sign in with GitHub
   as the initial admin: konnect makes you its first admin (with an alarm email, an `AdminsGranted` alarm says so, as it
   will for every admin made). From then on you run the admin verbs as yourself. The app installs
   from the browser.

7. **Make a team and invite people.** konnect is by invitation: no one else can sign up until a
   team's owner invites their GitHub username, and only an admin makes teams. Make the first team
   on the sign-in page, then invite people to it from the app.

8. **Point the command line at it.** The konnect command line has no installation of its own, so
   each person gives it yours once, when they first log in, and konnect keeps it with their login:

   ```sh
   npx @konjir/konnect login --url konnect.<domain>
   ```

   `konnect team invite` prints that line, with your address, for the people it invites. Until it
   is given, a command says how to give it. `KONNECT_URL` does the same as `--url`.

The break-glass admin token, for when no admin can sign in, is the secret the `AdminTokenSecret`
output names (`aws secretsmanager get-secret-value --secret-id <arn>`); every use of it is
recorded and alarmed.

## Updating

Every konnect release publishes its image as `public.ecr.aws/m9v6l3f8/konnect:<release>` (and
`ghcr.io/konjir/konnect:<release>`), for both architectures, where `<release>` is the release's
name, such as `release-2026-12-29.17`: the tag of its GitHub release, whose notes give the image.
No other release takes that tag. Releases up to `release-2026-12-28.16` have none: their images
went out under the server's version and `latest` alone. The image is also tagged with the server's version
(`:0.8.0`) and `:latest`, but a release doesn't raise the server's version, so those two move to
each release's image in turn. A stack already at one of them sees no change when it is given the
same tag again, and takes whatever image the tag then names the next time ECS deploys the service
for another reason (a change to the task's size, say), new migrations included and no snapshot
taken: update by the release's name, and a stack left at the default is better given one. To move
to a release, take a snapshot first
if the release has a new migration (an earlier release refuses a newer database, so it can't be
undone by an older image):
`aws rds create-db-snapshot --db-instance-identifier <DatabaseInstance> --db-snapshot-identifier konnect-before-<release>`.
Then update the stack with the new image, keeping every other parameter:

```sh
aws cloudformation update-stack --stack-name konnect --use-previous-template --capabilities CAPABILITY_IAM \
  --parameters ParameterKey=ImageUri,ParameterValue=public.ecr.aws/m9v6l3f8/konnect:<release> \
    $(for k in $(aws cloudformation describe-stacks --stack-name konnect --query 'Stacks[0].Parameters[?ParameterKey!=`ImageUri`].ParameterKey' --output text); do printf 'ParameterKey=%s,UsePreviousValue=true ' "$k"; done)
```

(or, in the CloudFormation console: Update → Use current template → change `ImageUri`). No release
publishes the template yet. One that changes the stack itself says so in its notes: check out
the release's tag and run `deploy-branch.sh` then, as below, with
`--image public.ecr.aws/m9v6l3f8/konnect:<release>` to keep to the published image (and
`--arch amd64` again if the stack runs x86: the script sets `CpuArchitecture` each time); it
deploys that commit's template too.

To run a commit that isn't released, run `deploy-branch.sh` again from it, with only `--profile`,
`--region` and `--domain` (and `--stack-name` if the stack isn't named `konnect`): it builds the
image into the account's own ECR, and every other parameter keeps its value.

The database's master password is rotated by RDS every 7 days. The task reads it again from its
secret as connections open (`KONJIR_DATABASE_SECRET`), so a rotation needs no restart. For the
minute or so RDS takes to rotate it, a new connection may be refused; those already open keep
working, and a call refused then answers 500 and signs nobody out.

## The parameters

| Parameter | Default | |
| --- | --- | --- |
| `DomainName` | (required) | konnect at `konnect.<domain>` |
| `KonnectHost` | `konnect.<domain>` | another host name |
| `HostedZoneId` | none | a Route 53 zone holding the host: DNS validation and an alias record |
| `CertificateArn` | none | your own ACM certificate for the host, instead of a new one |
| `GitHubClientId`, `GitHubClientSecret` | (required) | the OAuth app's; the secret is kept in Secrets Manager |
| `InitialAdmin` | none | the GitHub username made admin on first sign-in |
| `AlarmEmail` | none | where alarms go; empty, no alarms |
| `ArtifactBucketName` | a new bucket | your own S3 bucket for artifacts, in the stack's region |
| `ArtifactKmsKeyArn` | none (SSE-S3) | a KMS key for SSE-KMS: the new bucket's, or the one your bucket is encrypted with |
| `ImageUri` | `public.ecr.aws/m9v6l3f8/konnect:<version>`, the server's version as the template was made | the image, or your copy of it: a release's own, `…/konnect:<release>`, to update (*Updating*) |
| `CpuArchitecture` | `ARM64` | or `X86_64` |
| `TaskCpu`, `TaskMemory` | `512`, `1024` | half a vCPU, 1 GiB |
| `DbInstanceClass`, `DbAllocatedStorage` | `db.t4g.micro`, `20` | GiB of gp3 |
| `DbMultiAz`, `DbBackupRetentionDays` | `false`, `7` | |
| `LoadBalancerScheme`, `AllowedCidr` | `internet-facing`, `0.0.0.0/0` | `internal` for a konnect only on your network |
| `VpcId`, `LoadBalancerSubnetIds`, `TaskSubnetIds`, `DatabaseSubnetIds`, `TaskPublicIp` | a new VPC | your own; the task needs HTTPS out to GitHub, the push services (`fcm.googleapis.com`, `push.services.mozilla.com`, `web.push.apple.com`, `*.notify.windows.com`) and the image's registry |
| `LogRetentionDays` | `30` | |

The task's settings, all `KONJIR_*` variables (the server, `apps/server`, reads the rest):
`KONJIR_PUBLIC_HOST` (the one host), `KONJIR_TRUST_PROXY=on` (clients counted by the load balancer's
`X-Forwarded-For`), `KONJIR_INITIAL_ADMIN`, `KONJIR_GITHUB_CLIENT_ID` and `_SECRET`,
`KONJIR_ADMIN_TOKEN`, `KONJIR_ARTIFACT_BUCKET` (the artifacts' bucket; without one, a server on a public host has artifacts off), and the database as `KONJIR_DATABASE_HOST`, `_PORT`, `_NAME`, `_USER`,
`_PASSWORD`, `_SSLMODE` and `_SSLROOTCERT` (the image's entry makes the URL from them), with
`KONJIR_DATABASE_SECRET`, the secret the password is read from again as connections open. The image
sets `KONJIR_LISTEN_HOST=0.0.0.0` and `KONJIR_PORT=7420`.

The database's name and master user are fixed when RDS makes it, and changing either would replace
it with an empty one on an update, so the stack keeps the ones its first version made, for new
stacks too (`DATABASE` in `src/konnect-stack.ts`), and tells the task the same name.

## Reading the database

The database is private: it takes connections only from konnect's task, inside the stack's network,
with a password RDS keeps in Secrets Manager. To look at what's in it, to see whether an invitation
was accepted, say, run SQL from your terminal with `scripts/db-query.sh`:

```sh
deploy/aws/scripts/db-query.sh --profile <aws profile> --region <region> --stack-name konnect \
  --sql "select team_id, login, accepted_at, declined_at, withdrawn_at from team_invitation"
```

It prints each statement's rows as JSON. Several statements go in one `--sql` (or `--file`),
separated by a line holding only `;;`:

```
### 1 [{"team_id":"acme","login":"octocat","accepted_at":null,"declined_at":null,"withdrawn_at":null}]
```

How it works, so you can check it or do it by hand:

1. It reads the stack's outputs for the cluster, service and log group, and the service's task
   definition and network.
2. It registers a temporary task definition, `<stack>-db-query`. This is a copy of konnect's own:
   the same image, role, database secret, subnets and security group. Only the command changes, to a
   small Node script that connects as konnect does.
3. It runs that once on Fargate. The script runs every statement inside one `begin read only`
   transaction, then rolls back. PostgreSQL refuses anything that would write (`cannot execute
   UPDATE in a read-only transaction`), so the query can't change your data.
4. It prints the rows the task logged. Then it deletes that log stream, so your data doesn't stay
   in CloudWatch Logs, and deletes the temporary task definition.

The running service is never touched. It costs a few seconds of Fargate, and it needs the AWS CLI v2
and python3. The account's ECS task history keeps the SQL itself (as an environment variable of the
one-off task) for about an hour, not its results.

For anything beyond reading, use the shell below. Be careful: it's inside the live task.

## A shell in the task

`aws ecs execute-command --cluster <ClusterName> --task <task id> --container konnect --interactive --command sh`
(the Session Manager plugin for the AWS CLI is needed).

## Costs

At the default sizes in us-east-1, roughly **$60 to $70 a month**: the load balancer about $22
(with light traffic), the task about $14 (Graviton, half a vCPU and 1 GiB), the database about $14
(db.t4g.micro and 20 GiB), public IPv4 addresses about $11 (the load balancer's two and the
task's), and Secrets Manager, CloudWatch and Route 53 a few dollars. A Multi-AZ database adds about
$14, and a NAT gateway, if your own VPC routes the task through one, about $33.

## Deleting it

Deleting the stack keeps the database's final snapshot, konnect's logs and the artifacts' bucket,
if the stack made it (a bucket you named was never the stack's). Empty and delete the bucket
yourself if you don't want its artifacts. Turn the database's
deletion protection off first (RDS console, or `aws rds modify-db-instance --db-instance-identifier
<id> --no-deletion-protection --apply-immediately`), or CloudFormation stops at it. The ECR
repository `konnect` is the script's, not the stack's: delete it yourself.

## Development

`npx nx run @konjir/aws:build` writes the template to `deploy/aws/dist/konnect.template.json`
(no release publishes it yet: docs/plans/konnect-pwa-self-hosting.md, part 5); `test` checks it with CDK's assertions and AWS's offline
validator; `npm run synth -w @konjir/aws` runs `cdk synth` (the CLI runs `bin/konnect.ts` with tsx: no
TypeScript compiler API is used, so TypeScript 7 is enough).
