# konnect's server: the instance, its data volume attachment, a stable public address and its DNS
# names. One host, domain_name (konnect.konjir.com), serves everything: konnect's web app, sign-in,
# /mcp, /api, push and /healthz. The legacy hosts (kolab.konjir.com) point at the same address and
# answer /mcp, /oauth/*, /.well-known/* and /healthz for konnect clients set up before the move;
# the server redirects anything else on them to domain_name (KONJIR_LEGACY_HOSTS).
#
# The instance holds no state of its own: the database is on RDS (modules/database), and the
# storage module's data volume outlives it. That makes replacement safe, so a change to the boot
# script replaces the instance.
# The AMI is pinned at creation; refresh the OS with
#   terraform apply -replace=module.konnect.aws_instance.konnect

variable "name" { type = string }
variable "instance_type" { type = string }
variable "subnet_id" { type = string }
variable "security_group_id" { type = string }
variable "instance_profile_name" { type = string }
variable "data_volume_id" { type = string }
variable "artifact_bucket" { type = string }
variable "admin_token_param_name" { type = string }
variable "database_url_param_name" { type = string }
variable "database_ca_path" { type = string }
variable "domain_name" { type = string }

# Host names kept for konnect clients set up before the move to domain_name: each gets an A record
# to the same address, a certificate from Caddy, and the server answers its API there
# (KONJIR_LEGACY_HOSTS). Empty: none.
variable "legacy_domain_names" {
  type    = list(string)
  default = []
}
variable "zone_id" { type = string }
variable "letsencrypt_email" { type = string }

variable "node_version" {
  type    = string
  default = "22.23.3"
}
variable "caddy_version" {
  type    = string
  default = "2.11.7"
}

data "aws_region" "current" {}

data "aws_ssm_parameter" "al2023_arm64" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

resource "aws_instance" "konnect" {
  #checkov:skip=CKV_AWS_126:Basic 5-minute monitoring is enough for a test server
  ami                         = data.aws_ssm_parameter.al2023_arm64.insecure_value
  instance_type               = var.instance_type
  subnet_id                   = var.subnet_id
  vpc_security_group_ids      = [var.security_group_id]
  iam_instance_profile        = var.instance_profile_name
  associate_public_ip_address = false # the Elastic IP below is the public address
  user_data_replace_on_change = true
  monitoring                  = false
  ebs_optimized               = true

  user_data = templatefile("${path.module}/userdata.sh.tftpl", {
    domain         = var.domain_name
    legacy_hosts   = join(",", var.legacy_domain_names)
    caddy_sites    = join(", ", concat([var.domain_name], var.legacy_domain_names))
    bucket         = var.artifact_bucket
    region         = data.aws_region.current.region
    token_param    = var.admin_token_param_name
    database_param = var.database_url_param_name
    database_ca    = var.database_ca_path
    data_volume_id = var.data_volume_id
    caddy_email    = var.letsencrypt_email == "" ? "" : "email ${var.letsencrypt_email}"
    node_version   = var.node_version
    caddy_version  = var.caddy_version
  })

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_size           = 16
    volume_type           = "gp3"
    encrypted             = true
    delete_on_termination = true
  }

  tags = { Name = "${var.name}-konnect" }

  # Every name points at the address before a new instance boots, so Caddy's first certificate
  # requests for them can succeed.
  depends_on = [aws_route53_record.konnect, aws_route53_record.legacy]

  lifecycle {
    # The AMI is pinned at creation (README: OS refresh). With the Elastic IP associated, AWS reports
    # associate_public_ip_address as true; without this, every apply would replace the instance.
    ignore_changes = [ami, associate_public_ip_address]
  }
}

resource "aws_volume_attachment" "data" {
  device_name                    = "/dev/sdf"
  volume_id                      = var.data_volume_id
  instance_id                    = aws_instance.konnect.id
  stop_instance_before_detaching = true # clean unmount of the data volume on replacement
}

resource "aws_eip" "konnect" {
  domain = "vpc"
  tags   = { Name = "${var.name}-konnect" }
}

resource "aws_eip_association" "konnect" {
  instance_id   = aws_instance.konnect.id
  allocation_id = aws_eip.konnect.id
}

resource "aws_route53_record" "konnect" {
  zone_id = var.zone_id
  name    = var.domain_name
  type    = "A"
  ttl     = 300
  records = [aws_eip.konnect.public_ip]
}

# The legacy hosts, at the same address. To be removed once installed clients have moved.
resource "aws_route53_record" "legacy" {
  count   = length(var.legacy_domain_names)
  zone_id = var.zone_id
  name    = var.legacy_domain_names[count.index]
  type    = "A"
  ttl     = 300
  records = [aws_eip.konnect.public_ip]
}

output "instance_id" { value = aws_instance.konnect.id }
output "public_ip" { value = aws_eip.konnect.public_ip }

# Renamed from "hub" on 2026-10-11 (D11), then from "kolab" when Kolab was deleted and konnect
# became the product (2026-12-13). Keeps the Elastic IP and the rest in place. The old host's
# record, kolab.konjir.com's, is the first legacy host's now.
moved {
  from = aws_instance.hub
  to   = aws_instance.kolab
}
moved {
  from = aws_instance.kolab
  to   = aws_instance.konnect
}
moved {
  from = aws_eip.hub
  to   = aws_eip.kolab
}
moved {
  from = aws_eip.kolab
  to   = aws_eip.konnect
}
moved {
  from = aws_eip_association.hub
  to   = aws_eip_association.kolab
}
moved {
  from = aws_eip_association.kolab
  to   = aws_eip_association.konnect
}
moved {
  from = aws_route53_record.hub
  to   = aws_route53_record.kolab
}
moved {
  from = aws_route53_record.kolab
  to   = aws_route53_record.legacy[0]
}
