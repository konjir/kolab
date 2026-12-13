variable "aws_profile" {
  description = "AWS CLI profile used for every resource. Null: the environment's credentials, AWS_PROFILE on Lee's machine (deploy/konjir-ops.sh sets icedlee337) and the OIDC role in CI."
  type        = string
  default     = null
}

variable "region" {
  description = "Region for konnect's server."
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
  description = "konnect's one public host (KONJIR_PUBLIC_HOST): its web app, sign-in, /mcp, /api, push and /healthz. Must be inside zone_name."
  type        = string
  default     = "konnect.konjir.com"
}

# The legacy alias for installed konnect clients: every published konnect CLI and every running
# agent talks to https://kolab.konjir.com/mcp (the CLI's default, and stored sign-ins are keyed by
# that URL), so the old host keeps resolving to the same server, with a certificate from Caddy, and
# the server answers its API there (KONJIR_LEGACY_HOSTS) and redirects web pages to domain_name.
# Remove kolab.konjir.com once installed clients have moved (this replaces the instance).
variable "legacy_domain_names" {
  description = "Host names, inside zone_name, kept for konnect clients set up before the move to domain_name (KONJIR_LEGACY_HOSTS). Empty: none."
  type        = list(string)
  default     = ["kolab.konjir.com"]

  validation {
    condition     = alltrue([for h in var.legacy_domain_names : can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", h))])
    error_message = "legacy_domain_names are host names, such as kolab.konjir.com."
  }
  validation {
    condition     = !contains(var.legacy_domain_names, var.domain_name) && length(distinct(var.legacy_domain_names)) == length(var.legacy_domain_names)
    error_message = "legacy_domain_names are other names than domain_name, each once."
  }
}

variable "availability_zone" {
  description = "Zone for the instance and its data volume. Never change it after the first apply: the volume can't move zones."
  type        = string
  default     = "us-east-1a"
}

variable "instance_type" {
  description = "Graviton instance for konnect's server."
  type        = string
  default     = "t4g.small"
}

variable "data_volume_gib" {
  description = "Size of the server's data volume."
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
  description = "RDS instance class for konnect's database."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_allocated_gib" {
  description = "Storage for konnect's database."
  type        = number
  default     = 20
}

variable "db_deletion_protection" {
  description = "RDS deletion protection on konnect's database (P12, D75). Turn it off with an apply before terraform destroy (README: Tear down)."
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

# Sign in with Apple, beside GitHub (Lee, 2026-11-23): what konnect's server is to Apple, none of it secret.
# Each non-empty one is kept as a String parameter beside the admin token, /konjir/<name>/apple-signin-*,
# which start.sh reads. The private key is never Terraform's: Lee puts it himself as the SecureString
# /konjir/<name>/apple-signin-private-key (README). The server signs people in with Apple only when all
# four are there, and otherwise runs without Apple, saying so in one line.
variable "apple_signin_services_id" {
  description = "Sign in with Apple's Services ID, its client id on the web, whose return URL is https://<domain_name>/oauth/callback/apple (Apple's developer portal). Apple's own identifier, com.konjir.kolab.web, stays: a new one would be a new Services ID in Apple's portal. Empty: no parameter, and no Apple sign-in."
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
  description = "The key id of the Sign in with Apple private key the server signs its client secret with, the client secret's kid. The key itself is the SecureString /konjir/<name>/apple-signin-private-key, which Lee puts by hand. Empty: no parameter, and no Apple sign-in."
  type        = string
  default     = "Y45K8JX24T"
  validation {
    condition     = var.apple_signin_key_id == "" || can(regex("^[A-Z0-9]{10}$", var.apple_signin_key_id))
    error_message = "apple_signin_key_id is ten uppercase letters and digits, or empty."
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
