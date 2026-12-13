# Kolab in your AWS account

`deploy/aws` is Kolab's CloudFormation stack, written in CDK (TypeScript), and
`deploy/image` is the Docker image it runs (docs/plans/konnect-pwa-self-hosting.md, part 5).
One template, with no CDK bootstrap and no assets, makes:

- **Kolab's task** on ECS Fargate: one task of the image, its settings `KONJIR_*` variables, its
  logs in CloudWatch Logs. A deployment stops the old task before it starts the new one, so two
  releases never share the database (a minute or two without service, as a restart is today).
- **PostgreSQL 18 on RDS**: encrypted, deletion protection on, 7 days of backups (point-in-time
  restore), the master password managed by RDS in Secrets Manager, a final snapshot kept if the
  stack is deleted or the database replaced. Only the task reaches it, over verified TLS.
- **An Application Load Balancer** with one ACM certificate for `kolab.<domain>` and
  `konnect.<domain>`: HTTPS only (HTTP redirects), an hour's idle timeout for live streams, health
  checks on `/healthz`, and any other host answered 404. Internet-facing, or internal.
- **A network**: a new VPC (two public subnets for the load balancer and the task, which has a
  public address instead of a NAT gateway; two subnets with no way out for the database), or your
  own VPC and subnets. The task takes traffic from the load balancer alone.
- **Secrets** in Secrets Manager: the GitHub OAuth app's secret and the break-glass admin token.
- **Alarms** to an SNS topic emailing you: no healthy task, the load balancer's own 5xx answers,
  Kolab's error lines, a dead outbox job, the break-glass token used, someone made an admin, a log
  flood, and the database's CPU and free storage.

## The first install

What you need: an AWS account and a profile for it in the AWS CLI (v2) that may create all of the
above (an administrator's, for the first install); Docker with buildx; Node and this checkout,
with `npm install` run at its top.

1. **Choose the hosts.** By default Kolab is at `kolab.<domain>` and konnect at
   `konnect.<domain>` (`--kolab-host` and `--konnect-host` name others).

2. **The hosted zone** (optional, and the easy way). In Route 53, use the public hosted zone of
   `<domain>`, or make one (Route 53 → Hosted zones → Create hosted zone, `<domain>`, public) and
   give its four NS records to your registrar. Its id (`Z…`) is `--hosted-zone-id`. The stack then
   validates the certificate and points both hosts at the load balancer by itself. Without a zone,
   the stack waits while you add the certificate's two CNAME records at your DNS provider (they are
   in the stack's events, and in ACM, a minute after it starts), and its `DnsRecords` output says
   which CNAMEs point the two hosts at the load balancer.

3. **The GitHub OAuth app.** On GitHub: your organization's (or your own) Settings → Developer
   settings → OAuth Apps → New OAuth App:
   - Application name: Kolab
   - Homepage URL: `https://kolab.<domain>`
   - Authorization callback URL: `https://kolab.<domain>/oauth/callback/github`

   Register it, note its **Client ID**, and generate a **client secret**.

4. **Deploy**, from this checkout (commit first: the image is tagged with the commit):

   ```sh
   export KOLAB_GITHUB_CLIENT_SECRET='<the client secret>'   # or leave it unset, and the script asks
   deploy/aws/scripts/deploy-branch.sh --profile <profile> --region <region> --domain <domain> \
     --hosted-zone-id <Z…> --github-client-id <client id> \
     --initial-admin <your GitHub username> --alarm-email <you@example.com>
   ```

   It says each step as it goes: it checks who the profile is, makes the ECR repository `kolab`
   in that account (scanned on push, tags immutable), builds the image for Graviton (`--arch amd64`
   for x86) and pushes it, synthesizes the template with that image, and runs `cdk deploy`, which
   shows the IAM and security group changes and asks before making them. `--dry-run` stops before
   changing anything. Other parameters go as `--parameter Key=Value` (the list is below). It takes
   15 to 20 minutes, most of it the database; at the end it prints the stack's outputs.

5. **Confirm the alarms' email**: AWS sends a subscription confirmation to the alarm email.

6. **Sign in.** Open `https://kolab.<domain>` and sign in with GitHub as the initial admin:
   Kolab makes you its first admin (an `AdminsGranted` alarm says so, as it will for every admin
   made). From then on you run the admin verbs as yourself. konnect is at `https://konnect.<domain>`,
   installable from the browser.

The break-glass admin token, for when no admin can sign in, is the secret the `AdminTokenSecret`
output names (`aws secretsmanager get-secret-value --secret-id <arn>`); every use of it is
recorded and alarmed.

## Updating

Run `deploy-branch.sh` again from a newer commit, with only `--profile`, `--region` and `--domain`:
every other parameter keeps its value. A release with a new migration can't be undone by an older
image (an earlier release refuses a newer database), so take a snapshot first:
`aws rds create-db-snapshot --db-instance-identifier <DatabaseInstance> --db-snapshot-identifier kolab-before-<release>`.

The database's master password is rotated by RDS every 7 days. The task reads it as it starts, and
connections already open keep working; a new one after a rotation fails until the task restarts,
which the health checks do by themselves (a few minutes without service). Until Kolab reads the
password again on its own, restart the service soon after a rotation, or set the rotation's
schedule to a quiet time in Secrets Manager.

## The parameters

| Parameter | Default | |
| --- | --- | --- |
| `DomainName` | (required) | Kolab at `kolab.<domain>`, konnect at `konnect.<domain>` |
| `KolabHost`, `KonnectHost` | under the domain | other host names |
| `HostedZoneId` | none | a Route 53 zone holding both hosts: DNS validation and alias records |
| `CertificateArn` | none | your own ACM certificate for both hosts, instead of a new one |
| `GitHubClientId`, `GitHubClientSecret` | (required) | the OAuth app's; the secret is kept in Secrets Manager |
| `InitialAdmin` | none | the GitHub username made admin on first sign-in |
| `AlarmEmail` | none | where alarms go |
| `ImageUri` | `public.ecr.aws/konjir/kolab:<version>` | the image, or your copy of it |
| `CpuArchitecture` | `ARM64` | or `X86_64` |
| `TaskCpu`, `TaskMemory` | `512`, `1024` | half a vCPU, 1 GiB |
| `DbInstanceClass`, `DbAllocatedStorage` | `db.t4g.micro`, `20` | GiB of gp3 |
| `DbMultiAz`, `DbBackupRetentionDays` | `false`, `7` | |
| `LoadBalancerScheme`, `AllowedCidr` | `internet-facing`, `0.0.0.0/0` | `internal` for a Kolab only on your network |
| `VpcId`, `LoadBalancerSubnetIds`, `TaskSubnetIds`, `DatabaseSubnetIds`, `TaskPublicIp` | a new VPC | your own; the task needs HTTPS out to GitHub, the push services (`fcm.googleapis.com`, `push.services.mozilla.com`, `web.push.apple.com`) and the image's registry |
| `LogRetentionDays` | `30` | |

The task's settings, all `KONJIR_*` variables (`kolab help` lists the rest): `KONJIR_PUBLIC_HOST`,
`KONJIR_KONNECT_HOST`, `KONJIR_TRUST_PROXY=on` (clients counted by the load balancer's
`X-Forwarded-For`), `KONJIR_INITIAL_ADMIN`, `KONJIR_GITHUB_CLIENT_ID` and `_SECRET`,
`KONJIR_ADMIN_TOKEN`, and the database as `KONJIR_DATABASE_HOST`, `_PORT`, `_NAME`, `_USER`,
`_PASSWORD`, `_SSLMODE` and `_SSLROOTCERT` (the image's entry makes the URL from them). The image
sets `KONJIR_LISTEN_HOST=0.0.0.0` and `KONJIR_PORT=7420`.

## A shell in the task

`aws ecs execute-command --cluster <ClusterName> --task <task id> --container kolab --interactive --command "kolab --version"`
(the Session Manager plugin for the AWS CLI is needed). The image holds the `kolab` CLI.

## Costs

At the default sizes in us-east-1, roughly **$60 to $70 a month**: the load balancer about $22
(with light traffic), the task about $14 (Graviton, half a vCPU and 1 GiB), the database about $14
(db.t4g.micro and 20 GiB), public IPv4 addresses about $11 (the load balancer's two and the
task's), and Secrets Manager, CloudWatch and Route 53 a few dollars. A Multi-AZ database adds about
$14, and a NAT gateway, if your own VPC routes the task through one, about $33.

## Deleting it

Deleting the stack keeps the database's final snapshot and Kolab's logs. Turn the database's
deletion protection off first (RDS console, or `aws rds modify-db-instance --db-instance-identifier
<id> --no-deletion-protection --apply-immediately`), or CloudFormation stops at it. The ECR
repository `kolab` is the script's, not the stack's: delete it yourself.

## Development

`npx nx run @konjir/aws:build` writes the template a release publishes to
`deploy/aws/dist/kolab.template.json`; `test` checks it with CDK's assertions and AWS's offline
validator; `npm run synth -w @konjir/aws` runs `cdk synth` (the CLI runs `bin/kolab.ts` with tsx: no
TypeScript compiler API is used, so TypeScript 7 is enough).
