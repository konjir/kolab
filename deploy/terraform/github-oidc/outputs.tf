output "image_role_arn" {
  description = "The role release.yml's image job assumes to push konnect's image: set it as the repository variable KONNECT_IMAGE_ROLE."
  value       = aws_iam_role.image.arn
}

output "image_repository" {
  description = "konnect's public image repository, public.ecr.aws/m9v6l3f8/konnect (the registry's default alias)."
  value       = aws_ecrpublic_repository.konnect.repository_uri
}
