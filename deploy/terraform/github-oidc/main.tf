# What GitHub Actions may do in Konjir's AWS account, 747533038441: GitHub's OIDC identity provider
# there, and konjir.com's CAA record. The one role that trusts the provider is image.tf's, which
# pushes konnect's public image.
#
# Until 2026-12-28 this also made the role that deployed Konjir's own production from CI
# (konjir-deploy-production), its policies and permissions boundaries, and the document that
# installed a release. That production (Terraform, EC2 and RDS, at konnect.konjir.com) was deleted
# that day, and they went with it.
#
# Lee applies this from his machine, with his own credentials, whenever it changes (README:
# Releasing). The image role can neither read nor change it.

variable "repository" {
  description = "The GitHub repository whose release workflow may assume the image role, as owner/name."
  type        = string
  default     = "konjir/kolab"
}

# GitHub's immutable ids of the repository and its owner. The repository was created after GitHub
# turned on immutable OIDC subjects (gh api repos/konjir/kolab/actions/oidc/customization/sub shows
# use_immutable_subject: true, sub_claim_prefix repo:konjir@340888484/kolab@1414997919), so its
# tokens' subjects carry these ids, not only the names. A name can be freed and claimed by someone
# else; these ids can't. gh api repos/konjir/kolab --jq '{id, owner: .owner.id}' shows them.
variable "github_owner_id" {
  description = "The numeric id of the repository's owner, konjir."
  type        = string
  default     = "340888484"
}

variable "github_repository_id" {
  description = "The numeric id of the repository, konjir/kolab."
  type        = string
  default     = "1414997919"
}

variable "oidc_provider_exists" {
  description = "True if the account already has GitHub's OIDC provider (https://token.actions.githubusercontent.com): it is then looked up, not created. An account has at most one per URL."
  type        = bool
  default     = false
}

locals {
  issuer  = "token.actions.githubusercontent.com"
  zone    = "konjir.com"
  zone_id = "Z0507288XMQWHJUJUA0O" # konjir.com's hosted zone

  # How GitHub's default OIDC subject starts for this repository, which has immutable subjects: the
  # owner and the repository, each with its id.
  subject_prefix = "repo:${split("/", var.repository)[0]}@${var.github_owner_id}/${split("/", var.repository)[1]}@${var.github_repository_id}"

  oidc_provider_arn = var.oidc_provider_exists ? data.aws_iam_openid_connect_provider.github[0].arn : aws_iam_openid_connect_provider.github[0].arn
}

# ---- GitHub's OIDC identity provider

resource "aws_iam_openid_connect_provider" "github" {
  count          = var.oidc_provider_exists ? 0 : 1
  url            = "https://${local.issuer}"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.oidc_provider_exists ? 1 : 0
  url   = "https://${local.issuer}"
}

# ---- Which certificate authorities may issue for konjir.com

# Only Amazon (ACM, which a konnect stack's load balancer and a site's CloudFront distribution take
# their certificates from) and Let's Encrypt may issue for konjir.com and every name under it, and
# no one a wildcard. Nothing is served under konjir.com at present; the record stays for when
# something is.
resource "aws_route53_record" "caa" {
  zone_id = local.zone_id
  name    = local.zone
  type    = "CAA"
  ttl     = 3600
  records = ["0 issue \"amazon.com\"", "0 issue \"letsencrypt.org\"", "0 issuewild \";\""]
}
