# A fixture for tests/konnect_web.tftest.hcl: the konnect-web module on a small export of the shape
# expo export --platform web writes (tests/konnect-web/export), with both its providers configured
# here, where the test mocks them.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

provider "aws" {
  region = "us-east-1"
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}

module "konnect_web" {
  source = "../../modules/konnect-web"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  name         = "konjir-test"
  zone_id      = "Z0000000000000"
  domain_name  = "konnect.konjir.com"
  kolab_origin = "https://kolab.konjir.com"
  web_dir      = "${path.module}/export"
}

output "objects" { value = module.konnect_web.objects }
output "csp" { value = module.konnect_web.csp }
