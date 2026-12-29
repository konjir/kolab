# Applies the image role offline, against a mocked AWS provider, and checks who may assume it and
# what it may push to. Nothing reaches AWS. Run from deploy/terraform/github-oidc:
#   terraform init -backend=false && terraform test

mock_provider "aws" {
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = { arn = "arn:aws:iam::747533038441:oidc-provider/token.actions.githubusercontent.com" }
  }
  mock_resource "aws_ecrpublic_repository" {
    defaults = { arn = "arn:aws:ecr-public::747533038441:repository/konnect", repository_uri = "public.ecr.aws/m9v6l3f8/konnect" }
  }
}

variables {
  trust = "token.actions.githubusercontent.com"
}

run "image_role" {
  # Only release.yml on main, of this repository by id, may push konnect's image.
  assert {
    condition = jsondecode(aws_iam_role.image.assume_role_policy).Statement[0].Condition.StringEquals == {
      "${var.trust}:aud"                 = "sts.amazonaws.com"
      "${var.trust}:sub"                 = "repo:konjir@340888484/kolab@1414997919:ref:refs/heads/main"
      "${var.trust}:repository_id"       = "1414997919"
      "${var.trust}:repository_owner_id" = "340888484"
      "${var.trust}:job_workflow_ref"    = "konjir/kolab/.github/workflows/release.yml@refs/heads/main"
      "${var.trust}:ref"                 = "refs/heads/main"
    }
    error_message = "only release.yml on main, of this repository by id, may assume the image role"
  }
  # It pushes to konnect's repository alone; only sign-in takes no resource.
  assert {
    condition = alltrue([for s in jsondecode(aws_iam_role_policy.image.policy).Statement :
      s.Resource == "arn:aws:ecr-public::747533038441:repository/konnect" || (s.Resource == "*" && toset(s.Action) == toset(["ecr-public:GetAuthorizationToken", "sts:GetServiceBearerToken"]))
    ])
    error_message = "the image role may push only to public.ecr.aws/m9v6l3f8/konnect"
  }
}
