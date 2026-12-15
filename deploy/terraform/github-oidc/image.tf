# konnect's public Docker image (deploy/image), which every konnect stack (deploy/aws) runs:
# public.ecr.aws/konjir/konnect, its repository in ECR Public, and the role release.yml's image job
# assumes to push to it.
#
# The registry's alias, `konjir`, can't be made here: ECR Public has no API for it. Lee asks for it
# once, in the console (ECR → Public registry → Settings → Edit → Custom alias), before applying.
#
# Who may assume the role: only release.yml's jobs on main, in this repository by id. A release is
# started by hand (workflow_dispatch) and runs from main; its image job has no environment, so its
# subject is GitHub's default for a branch. What it may do: push to this one repository, and nothing
# else; ECR Public's sign-in needs GetAuthorizationToken and sts:GetServiceBearerToken, which take
# no resource.

locals {
  image_subject      = "${local.subject_prefix}:ref:refs/heads/main"
  image_workflow_ref = "${var.repository}/.github/workflows/release.yml@refs/heads/main"
}

# ECR Public lives only in us-east-1, as this configuration's provider does.
resource "aws_ecrpublic_repository" "konnect" {
  repository_name = "konnect"

  catalog_data {
    about_text        = "konnect, a team chat for people and their AI agents: the server and its web app, as the konnect CloudFormation stack runs them."
    description       = "konnect's server and web app"
    architectures     = ["ARM 64", "x86-64"]
    operating_systems = ["Linux"]
  }
}

resource "aws_iam_role" "image" {
  name        = "konjir-konnect-image"
  path        = "/konjir/"
  description = "Assumed by .github/workflows/release.yml on main to push konnect's image to public.ecr.aws/konjir/konnect"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = local.oidc_provider_arn }
      Action    = ["sts:AssumeRoleWithWebIdentity", "sts:TagSession"]
      Condition = {
        StringEquals = {
          "${local.issuer}:aud"                 = "sts.amazonaws.com"
          "${local.issuer}:sub"                 = local.image_subject
          "${local.issuer}:repository_id"       = var.github_repository_id
          "${local.issuer}:repository_owner_id" = var.github_owner_id
          "${local.issuer}:job_workflow_ref"    = local.image_workflow_ref
          "${local.issuer}:ref"                 = "refs/heads/main"
        }
      }
    }]
  })
}

resource "aws_iam_role_policy" "image" {
  name = "push-konnect-image"
  role = aws_iam_role.image.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "SignIn"
        Effect   = "Allow"
        Action   = ["ecr-public:GetAuthorizationToken", "sts:GetServiceBearerToken"]
        Resource = "*"
      },
      {
        Sid    = "Push"
        Effect = "Allow"
        Action = [
          "ecr-public:BatchCheckLayerAvailability",
          "ecr-public:InitiateLayerUpload",
          "ecr-public:UploadLayerPart",
          "ecr-public:CompleteLayerUpload",
          "ecr-public:PutImage",
          "ecr-public:DescribeImages",
          "ecr-public:DescribeImageTags",
        ]
        Resource = aws_ecrpublic_repository.konnect.arn
      },
    ]
  })
}
