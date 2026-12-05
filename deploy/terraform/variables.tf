variable "aws_profile" {
  description = "AWS CLI profile used for every resource. Null: the environment's credentials, AWS_PROFILE on Lee's machine (deploy/konjir-ops.sh sets icedlee337) and the OIDC role in CI."
  type        = string
  default     = null
}

variable "region" {
  description = "Region for Kolab."
  type        = string
  default     = "us-east-1"
}

variable "name" {
  description = "Name prefix for every resource; also the tag that groups them."
  type        = string
  default     = "konjir-test"
}

variable "zone_name" {
  description = "Route 53 hosted zone that already exists in the account."
  type        = string
  default     = "konjir.com"
}

variable "domain_name" {
  description = "Public hostname for Kolab. Must be inside zone_name."
  type        = string
  default     = "kolab.konjir.com"
}

variable "availability_zone" {
  description = "Zone for the instance and its data volume. Never change it after the first apply: the volume can't move zones."
  type        = string
  default     = "us-east-1a"
}

variable "instance_type" {
  description = "Graviton instance for Kolab."
  type        = string
  default     = "t4g.small"
}

variable "data_volume_gib" {
  description = "Size of Kolab's data volume."
  type        = number
  default     = 20
}

variable "final_snapshot_on_destroy" {
  description = "Snapshot the data volume and the database when they are destroyed. Set false for a teardown that leaves nothing behind."
  type        = bool
  default     = true
}

variable "letsencrypt_email" {
  description = "Optional contact address for certificate expiry notices."
  type        = string
  default     = ""
}

variable "app_source_dir" {
  description = "The Konjir source tree to ship. Defaults to this repository."
  type        = string
  default     = null
}

variable "postgres_version" {
  description = "Postgres major version on RDS. RDS picks the minor version and upgrades it automatically; a pinned minor would make the next apply try to downgrade."
  type        = string
  default     = "18"
}

variable "db_instance_class" {
  description = "RDS instance class for Kolab's database."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_allocated_gib" {
  description = "Storage for Kolab's database."
  type        = number
  default     = 20
}

variable "db_deletion_protection" {
  description = "RDS deletion protection on Kolab's database (P12, D75). Turn it off with an apply before terraform destroy (README: Tear down)."
  type        = bool
  default     = true
}

variable "alarm_email" {
  description = "The operator's email address for alarms (P11, D68). Set: Terraform subscribes it to the alarm topic, and AWS emails it a link to confirm, once. Empty: no subscriber, and alarms email no one."
  type        = string
  default     = ""

  validation {
    condition     = var.alarm_email == "" || can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alarm_email))
    error_message = "alarm_email is an email address, or empty."
  }
}

variable "github_oauth_client_id" {
  description = "Client id of the GitHub OAuth app people sign in with (D55); it is public. Its callback URL is https://<domain_name>/oauth/callback/github. Its secret is never Terraform's: put it with aws ssm put-parameter (README). Empty: no GitHub sign-in."
  type        = string
  default     = "Ov23licO2Gy9ngM4tgPE"
}

# Sign in with Apple, beside GitHub (Lee, 2026-11-23): what Kolab is to Apple, none of it secret.
# Each non-empty one is kept as a String parameter beside the admin token, /konjir/<name>/apple-signin-*,
# which start.sh reads. The private key is never Terraform's: Lee puts it himself as the SecureString
# /konjir/<name>/apple-signin-private-key (README). Kolab signs people in with Apple only when all
# four are there, and otherwise runs without Apple, saying so in one line.
variable "apple_signin_services_id" {
  description = "Sign in with Apple's Services ID, its client id on the web (e.g. com.konjir.kolab.web), whose return URL is https://<domain_name>/oauth/callback/apple (Apple's developer portal). Empty: no parameter, and no Apple sign-in."
  type        = string
  default     = "com.konjir.kolab.web"
  validation {
    condition     = var.apple_signin_services_id == "" || can(regex("^[A-Za-z0-9][A-Za-z0-9.-]{0,154}$", var.apple_signin_services_id))
    error_message = "apple_signin_services_id is a reverse-DNS identifier, such as com.konjir.kolab.web, or empty."
  }
}

variable "apple_signin_team_id" {
  description = "The Apple Developer team the Services ID and the Sign in with Apple key belong to: the client secret's iss. Empty: no parameter, and no Apple sign-in."
  type        = string
  default     = "7Y8QD34KJQ"
  validation {
    condition     = var.apple_signin_team_id == "" || can(regex("^[A-Z0-9]{10}$", var.apple_signin_team_id))
    error_message = "apple_signin_team_id is ten uppercase letters and digits, or empty."
  }
}

variable "apple_signin_key_id" {
  description = "The key id of the Sign in with Apple private key Kolab signs its client secret with, the client secret's kid. The key itself is the SecureString /konjir/<name>/apple-signin-private-key, which Lee puts by hand. Empty: no parameter, and no Apple sign-in."
  type        = string
  default     = "Y45K8JX24T"
  validation {
    condition     = var.apple_signin_key_id == "" || can(regex("^[A-Z0-9]{10}$", var.apple_signin_key_id))
    error_message = "apple_signin_key_id is ten uppercase letters and digits, or empty."
  }
}

variable "cli_npm_spec" {
  description = "The published CLI's npm spec, pinned to an exact version (@konjir/kolab@X.Y.Z; konjir@X.Y.Z up to 0.8.0), that Kolab's web page shows in its npx commands (W3.7). Kept as the SSM parameter /konjir/<name>/cli-npm-spec, which start.sh reads when Kolab starts. Bump it after each CLI release (README). The page shows npx <spec> connect claude with it, which needs a CLI that carries the channel: konjir 0.7.0 or later, or any @konjir/kolab (W9.5). Empty: no parameter, and the page shows no npx commands."
  type        = string
  default     = "@konjir/kolab@0.9.1"

  # The server's rule, isPinnedNpmSpec in apps/server/src/kolab-server.module.ts: Kolab refuses to
  # start on anything else.
  validation {
    condition     = var.cli_npm_spec == "" || can(regex("^(@[a-z0-9][a-z0-9._~-]*/)?[a-z0-9][a-z0-9._~-]*@(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$", var.cli_npm_spec))
    error_message = "cli_npm_spec is a package pinned to an exact version, such as @konjir/kolab@1.2.3, or empty."
  }
}

variable "site_enabled" {
  description = "Serve the marketing site (site/) at www.<zone_name>, with the apex redirecting there (D81). On by default: this stack, konjir-test, is production (staging was dropped, D83). Set it false only for a stack that mustn't own konjir.com, such as a throwaway copy in the same zone."
  type        = bool
  default     = true
}

# A release built before Terraform runs (W2.23, D76): .github/workflows/deploy.yml packs the commit
# once with deploy/release/pack.sh and applies that zip. Both null: Terraform runs pack.sh on
# app_source_dir itself, as a local apply always has.
variable "release_zip" {
  description = "Path to a release zip deploy/release/pack.sh wrote. Set with release_id, or neither."
  type        = string
  default     = null
}

variable "release_id" {
  description = "The release id pack.sh printed for release_zip: the commit's tree id without site/."
  type        = string
  default     = null

  validation {
    condition     = var.release_id == null || can(regex("^[0-9a-f]{40}([0-9a-f]{24})?$", var.release_id))
    error_message = "release_id is a tree id (40 or 64 hex characters)."
  }
  validation {
    condition     = (var.release_id == null) == (var.release_zip == null)
    error_message = "Set release_zip and release_id together, or neither."
  }
}

# konnect's web interface (docs/plans/konnect-web.md), built before Terraform runs:
# .github/workflows/deploy.yml exports apps/konnect-mobile for the web in a job with no credentials,
# and plan and apply publish that one build. Null: konnect.<zone_name> isn't made, and a stack that
# has it plans its removal, which deploy/plan.sh refuses (it deletes a bucket).
variable "konnect_web_dir" {
  description = "Path to the directory expo export --platform web wrote for apps/konnect-mobile (production variant). Null serves no web interface."
  type        = string
  default     = null

  validation {
    condition     = var.konnect_web_dir == null || fileexists("${coalesce(var.konnect_web_dir, ".")}/index.html")
    error_message = "konnect_web_dir holds a web export: its index.html isn't there."
  }
}
