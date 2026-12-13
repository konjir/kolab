provider "aws" {
  region  = var.region
  profile = var.aws_profile

  default_tags {
    tags = {
      Project   = "konjir"
      Stack     = var.name
      ManagedBy = "terraform"
    }
  }
}

# CloudFront takes certificates only from us-east-1, whatever var.region is.
provider "aws" {
  alias   = "us_east_1"
  region  = "us-east-1"
  profile = var.aws_profile

  default_tags {
    tags = {
      Project   = "konjir"
      Stack     = var.name
      ManagedBy = "terraform"
    }
  }
}

data "aws_route53_zone" "this" {
  name         = var.zone_name
  private_zone = false
}

data "aws_partition" "current" {}
data "aws_caller_identity" "current" {}

locals {
  az = var.availability_zone

  # The permissions boundaries deploy/terraform/github-oidc makes (W2.23). The deploy role may create
  # or change the instance role and the snapshot role only with these attached, so neither can hold
  # more than they allow, whatever its own policy says.
  boundary_prefix = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:policy/konjir/${var.name}"
}

module "network" {
  source = "./modules/network"
  name   = var.name
  az     = local.az
}

module "storage" {
  source         = "./modules/storage"
  name           = var.name
  az             = local.az
  data_gib       = var.data_volume_gib
  final_snapshot = var.final_snapshot_on_destroy

  permissions_boundary_arn = "${local.boundary_prefix}-dlm-boundary"
}

module "secrets" {
  source           = "./modules/secrets"
  name             = var.name
  github_client_id = var.github_oauth_client_id

  apple_signin_services_id = var.apple_signin_services_id
  apple_signin_team_id     = var.apple_signin_team_id
  apple_signin_key_id      = var.apple_signin_key_id
}

# The break-glass admin token is no longer Terraform's (W2.22): forget the generated value and its
# parameter without destroying the parameter, which the server keeps reading until
# deploy/konjir-ops.sh rotate-admin-token replaces its value.
removed {
  from = module.secrets.random_password.admin_token
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.secrets.aws_ssm_parameter.admin_token
  lifecycle {
    destroy = false
  }
}

module "database" {
  source              = "./modules/database"
  name                = var.name
  subnet_ids          = module.network.db_subnet_ids
  security_group_id   = module.network.db_security_group_id
  postgres_version    = var.postgres_version
  instance_class      = var.db_instance_class
  allocated_gib       = var.db_allocated_gib
  final_snapshot      = var.final_snapshot_on_destroy
  deletion_protection = var.db_deletion_protection
}

module "iam" {
  source                 = "./modules/iam"
  name                   = var.name
  artifact_bucket_arn    = module.storage.artifact_bucket_arn
  admin_token_param_arn  = module.secrets.admin_token_param_arn
  database_url_param_arn = module.database.database_url_param_arn
  github_param_arns      = module.secrets.github_param_arns
  log_group_arn          = module.monitoring.log_group_arn
  metrics_namespace      = module.monitoring.metrics_namespace

  expo_access_token_param_arn = module.secrets.expo_access_token_param_arn
  apple_param_arns            = module.secrets.apple_param_arns

  permissions_boundary_arn = "${local.boundary_prefix}-instance-boundary"
}

# Logs and alarms (P11, D68): failures are noticed before users report them.
module "monitoring" {
  source                 = "./modules/monitoring"
  name                   = var.name
  domain_name            = var.domain_name
  db_instance_identifier = module.database.identifier
  alarm_email            = var.alarm_email
}

# konnect's server, at domain_name, with the legacy hosts beside it (variables.tf).
module "konnect" {
  source                  = "./modules/konnect"
  name                    = var.name
  instance_type           = var.instance_type
  subnet_id               = module.network.subnet_id
  security_group_id       = module.network.security_group_id
  instance_profile_name   = module.iam.instance_profile_name
  data_volume_id          = module.storage.data_volume_id
  artifact_bucket         = module.storage.artifact_bucket
  admin_token_param_name  = module.secrets.admin_token_param_name
  database_url_param_name = module.database.database_url_param_name
  database_ca_path        = module.database.ca_path
  domain_name             = var.domain_name
  legacy_domain_names     = var.legacy_domain_names
  zone_id                 = data.aws_route53_zone.this.zone_id
  letsencrypt_email       = var.letsencrypt_email
}

# The server was named "hub" until 2026-10-11 (D11), and "kolab" until Kolab was deleted
# (2026-12-13).
moved {
  from = module.hub
  to   = module.kolab
}
moved {
  from = module.kolab
  to   = module.konnect
}

# konnect.konjir.com was konnect's Expo web build on CloudFront (modules/konnect-web, deleted with
# the Expo app): its A record becomes the server's, at the Elastic IP, in one Route 53 change, so the
# name is never without a record and the new record never collides with the old. The rest of that
# module (its bucket, distribution, certificate, validation records and AAAA record) is destroyed.
# A state without it (no web build was ever deployed) moves nothing, and the record is created.
moved {
  from = module.konnect_web[0].aws_route53_record.alias["A"]
  to   = module.konnect.aws_route53_record.konnect
}

module "release" {
  source          = "./modules/release"
  name            = var.name
  source_dir      = coalesce(var.app_source_dir, abspath("${path.root}/../.."))
  artifact_bucket = module.storage.artifact_bucket
  instance_id     = module.konnect.instance_id
  domain_name     = var.domain_name
  release_zip     = var.release_zip
  release_id      = var.release_id

  # The instance must be attached to its data volume and reachable before a release installs,
  # and the log group and the role's right to write it there before the release's observe.sh
  # starts the CloudWatch agent.
  depends_on = [module.konnect, module.iam, module.monitoring]
}

# The marketing site (D81), at www.konjir.com, to which konjir.com redirects: the files in site/,
# on S3 behind CloudFront. This stack, konjir-test, is production (staging was dropped, D83), so
# site_enabled defaults to true.
module "site" {
  source = "./modules/site"
  count  = var.site_enabled ? 1 : 0

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  name        = var.name
  zone_id     = data.aws_route53_zone.this.zone_id
  domain_name = var.zone_name
  site_dir    = abspath("${path.root}/../../site")
}
