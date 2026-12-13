# The konnect server instance's role: Systems Manager access (no SSH), and reads of its releases and,
# by name, its admin token and database URL, the GitHub OAuth app's client id and the
# secret Lee puts by hand (D55), Sign in with Apple's ids and the private key Lee puts by hand, and
# Expo's access token for push (S4). The SecureStrings use the AWS-managed SSM key, whose key policy
# lets the account's principals decrypt through SSM, so no KMS statement is needed.
# The CloudWatch agent (P11, D68) may write the server's log group and put metrics in its one
# namespace, and nothing more: no other log group, no namespace of anyone else's.
# Nothing else: the server makes no model calls (REV5), so it has no Bedrock access.
#
# The role's, policy's and profile's AWS names keep "kolab" (konjir-test-kolab-…, konjir-kolab):
# a new name would replace them, and the deploy role can't create a role (deploy/terraform/github-oidc
# allows only role/konjir-test-kolab-*), so only Lee could make it again. Their Terraform addresses
# are konnect's.

variable "name" { type = string }
variable "artifact_bucket_arn" { type = string }
variable "admin_token_param_arn" { type = string }
variable "database_url_param_arn" { type = string }
variable "github_param_arns" {
  type    = list(string)
  default = []
}

# Sign in with Apple's parameters: the Services ID, team id and key id Terraform keeps, and the private key Lee puts by hand.
variable "apple_param_arns" {
  type    = list(string)
  default = []
}

# Expo's access token for push notifications (S4), which Terraform makes with a placeholder and Lee fills in.
variable "expo_access_token_param_arn" {
  type    = string
  default = ""
}

variable "log_group_arn" { type = string }
variable "metrics_namespace" { type = string }

# The permissions boundary deploy/terraform/github-oidc makes for this environment (W2.23). The
# deploy roles may create or change a role only with it attached, so a role made from CI can't
# hold more than it allows, whatever its own policy says.
variable "permissions_boundary_arn" { type = string }

data "aws_partition" "current" {}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "konnect" {
  name_prefix          = "${var.name}-kolab-"
  assume_role_policy   = data.aws_iam_policy_document.assume.json
  permissions_boundary = var.permissions_boundary_arn
}

resource "aws_iam_role_policy_attachment" "ssm_core" {
  role       = aws_iam_role.konnect.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

data "aws_iam_policy_document" "konnect" {
  statement {
    sid       = "ReadReleases"
    actions   = ["s3:GetObject"]
    resources = ["${var.artifact_bucket_arn}/releases/*"]
  }
  statement {
    sid       = "ListReleases"
    actions   = ["s3:ListBucket"]
    resources = [var.artifact_bucket_arn]
  }
  statement {
    sid       = "ReadAdminTokenAndDatabaseUrl"
    actions   = ["ssm:GetParameter"]
    resources = concat([var.admin_token_param_arn, var.database_url_param_arn], var.github_param_arns, var.apple_param_arns, compact([var.expo_access_token_param_arn]))
  }
  # The CloudWatch agent ships the journal's copies into streams of the server's log group. Terraform
  # creates the group and sets its retention, so the agent may neither.
  statement {
    sid       = "ShipLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"]
    resources = [var.log_group_arn, "${var.log_group_arn}:*"]
  }
  # PutMetricData has no resource; its namespace condition is how it is scoped.
  statement {
    sid       = "PutMetrics"
    actions   = ["cloudwatch:PutMetricData"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "cloudwatch:namespace"
      values   = [var.metrics_namespace]
    }
  }
}

resource "aws_iam_role_policy" "konnect" {
  name   = "konjir-kolab"
  role   = aws_iam_role.konnect.id
  policy = data.aws_iam_policy_document.konnect.json
}

resource "aws_iam_instance_profile" "konnect" {
  name_prefix = "${var.name}-kolab-"
  role        = aws_iam_role.konnect.name
}

output "instance_profile_name" { value = aws_iam_instance_profile.konnect.name }
output "role_arn" { value = aws_iam_role.konnect.arn }

# Renamed from "hub" on 2026-10-11 (D11), then from "kolab" (2026-12-13), in Terraform only: AWS's
# names stay (above).
moved {
  from = aws_iam_role.hub
  to   = aws_iam_role.kolab
}
moved {
  from = aws_iam_role.kolab
  to   = aws_iam_role.konnect
}
moved {
  from = aws_iam_role_policy.hub
  to   = aws_iam_role_policy.kolab
}
moved {
  from = aws_iam_role_policy.kolab
  to   = aws_iam_role_policy.konnect
}
moved {
  from = aws_iam_instance_profile.hub
  to   = aws_iam_instance_profile.kolab
}
moved {
  from = aws_iam_instance_profile.kolab
  to   = aws_iam_instance_profile.konnect
}
