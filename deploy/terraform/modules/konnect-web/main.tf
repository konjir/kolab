# konnect in a browser (docs/plans/konnect-web.md), served at konnect.konjir.com: the web export of
# apps/konnect-mobile, a single-page app of static files, which calls Kolab's /mcp from the page.
#  - a private, versioned, encrypted bucket that only this CloudFront distribution reads (OAC)
#  - CloudFront for konnect.konjir.com. A CloudFront Function (spa.js) answers every path that
#    isn't one of the build's files with the page itself, index.html, which routes it: every screen
#    has an address. A file of the build that is missing stays a 404, never the page
#  - an ACM certificate in us-east-1, validated through the konjir.com zone
#  - security headers on every response. The Content-Security-Policy is what guards the sign-in the
#    page keeps in the browser's storage: scripts from the page's own origin only, none inline, and
#    connections to Kolab alone. apps/konnect-mobile/scripts/web-csp.mjs has the same policy for a
#    server on this machine, and the app's tests hold the two equal
#  - every file of the build uploaded with its content type and cache policy: the files Expo names
#    by their content's hash (under _expo/static/ and assets/) cached a year as immutable, and
#    index.html never cached, so a deploy shows at the next load and needs no invalidation. The
#    build (deploy.yml) keeps the build before's hashed files beside its own, so a tab open across
#    a deploy still finds the screens it hasn't loaded yet
#
# Its names begin "<name>-site-", as the marketing site's do: the bucket and function rights CI's
# deploy role has for the site cover these (deploy/terraform/github-oidc).

terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.us_east_1]
    }
  }
}

variable "name" { type = string }
variable "zone_id" { type = string }

variable "domain_name" {
  description = "The host the app is served at, such as konnect.konjir.com."
  type        = string
}

variable "kolab_origin" {
  description = "The one origin the page may connect to besides its own: Kolab's, such as https://kolab.konjir.com."
  type        = string

  validation {
    condition     = can(regex("^https://[a-z0-9.-]+$", var.kolab_origin))
    error_message = "kolab_origin is an https origin: a scheme and a host, no path."
  }
}

variable "web_dir" {
  description = "The directory of the web export (expo export --platform web) whose files are published."
  type        = string
}

locals {
  # As apps/konnect-mobile/scripts/web-csp.mjs (the app's test/web-build.test.ts compares them).
  # style-src allows inline styles: react-native-web writes its style sheet into the page, and
  # Expo's index.html carries one <style>. Avatars are GitHub's (src/Avatar.tsx).
  csp = join("; ", [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://avatars.githubusercontent.com https://github.com",
    "font-src 'self'",
    "connect-src 'self' ${var.kolab_origin}",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ])

  files = toset([for f in fileset(var.web_dir, "**") : f if !startswith(basename(f), ".")])
  # What Expo names by its content's hash, and the rest: the page and what names the build's files.
  hashed = toset([for f in local.files : f if startswith(f, "_expo/static/") || startswith(f, "assets/")])
  named  = setsubtract(local.files, local.hashed)

  content_types = {
    css   = "text/css; charset=utf-8"
    html  = "text/html; charset=utf-8"
    ico   = "image/x-icon"
    jpeg  = "image/jpeg"
    jpg   = "image/jpeg"
    js    = "text/javascript; charset=utf-8"
    json  = "application/json"
    png   = "image/png"
    svg   = "image/svg+xml"
    ttf   = "font/ttf"
    txt   = "text/plain; charset=utf-8"
    webp  = "image/webp"
    woff2 = "font/woff2"
  }
}

# --- Bucket ---

resource "aws_s3_bucket" "web" {
  #checkov:skip=CKV_AWS_18:A static app rebuilt from the repository; CloudFront is the only reader
  #checkov:skip=CKV_AWS_144:The app is rebuildable from the repository; no replication
  #checkov:skip=CKV_AWS_145:SSE-S3 is sufficient for a public web app's files
  #checkov:skip=CKV2_AWS_62:Nothing consumes bucket events
  bucket_prefix = "${var.name}-site-konnect-"
  force_destroy = true # every object is a file of a build
}

resource "aws_s3_bucket_public_access_block" "web" {
  bucket                  = aws_s3_bucket.web.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "web" {
  bucket = aws_s3_bucket.web.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_versioning" "web" {
  bucket = aws_s3_bucket.web.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "web" {
  bucket = aws_s3_bucket.web.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "web" {
  bucket = aws_s3_bucket.web.id
  rule {
    id     = "expire-replaced-files"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration { noncurrent_days = 30 }
    abort_incomplete_multipart_upload { days_after_initiation = 7 }
  }
}

data "aws_iam_policy_document" "web" {
  statement {
    sid       = "CloudFrontReads"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.web.arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.web.arn]
    }
  }

  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    resources = [aws_s3_bucket.web.arn, "${aws_s3_bucket.web.arn}/*"]
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "web" {
  bucket     = aws_s3_bucket.web.id
  policy     = data.aws_iam_policy_document.web.json
  depends_on = [aws_s3_bucket_public_access_block.web]
}

# Expo names these by their content's hash, so one never changes.
resource "aws_s3_object" "web" {
  for_each = local.hashed

  bucket        = aws_s3_bucket.web.id
  key           = each.value
  source        = "${var.web_dir}/${each.value}"
  etag          = filemd5("${var.web_dir}/${each.value}")
  content_type  = lookup(local.content_types, lower(reverse(split(".", basename(each.value)))[0]), "application/octet-stream")
  cache_control = "public, max-age=31536000, immutable"

  depends_on = [aws_s3_bucket_server_side_encryption_configuration.web]
}

# index.html names the files above, so it is asked for again at every load, and it is uploaded
# only once they all are: a page never names a script that isn't there yet.
resource "aws_s3_object" "page" {
  for_each = local.named

  bucket        = aws_s3_bucket.web.id
  key           = each.value
  source        = "${var.web_dir}/${each.value}"
  etag          = filemd5("${var.web_dir}/${each.value}")
  content_type  = lookup(local.content_types, lower(reverse(split(".", basename(each.value)))[0]), "application/octet-stream")
  cache_control = "no-cache"

  depends_on = [aws_s3_object.web]
}

# --- Certificate ---

resource "aws_acm_certificate" "web" {
  provider          = aws.us_east_1
  domain_name       = var.domain_name
  validation_method = "DNS"

  lifecycle { create_before_destroy = true }
}

resource "aws_route53_record" "validation" {
  for_each = {
    for o in aws_acm_certificate.web.domain_validation_options : o.domain_name => {
      name   = o.resource_record_name
      type   = o.resource_record_type
      record = o.resource_record_value
    }
  }

  zone_id         = var.zone_id
  name            = each.value.name
  type            = each.value.type
  records         = [each.value.record]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "web" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.web.arn
  validation_record_fqdns = [for r in aws_route53_record.validation : r.fqdn]
}

# --- CloudFront ---

resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "${var.name}-site-konnect"
  description                       = "${var.domain_name}: CloudFront reads the app's bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_function" "spa" {
  name    = "${var.name}-site-konnect-spa"
  runtime = "cloudfront-js-2.0"
  comment = "${var.domain_name}: a path that isn't a file of the build is the page, which routes it"
  publish = true
  code    = file("${path.module}/spa.js")
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

resource "aws_cloudfront_response_headers_policy" "web" {
  name    = "${var.name}-site-konnect-security"
  comment = "${var.domain_name}: security headers"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 63072000
      include_subdomains         = true
      preload                    = false
      override                   = true
    }
    content_security_policy {
      content_security_policy = local.csp
      override                = true
    }
    content_type_options { override = true }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    # The sign-in's answer arrives in /oauth's address: nothing of an address goes to another origin.
    referrer_policy {
      referrer_policy = "same-origin"
      override        = true
    }
  }

  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = "camera=(), microphone=(), geolocation=()"
      override = true
    }
  }
}

resource "aws_cloudfront_distribution" "web" {
  #checkov:skip=CKV_AWS_68:No WAF: static files with nothing to attack behind them; Kolab guards itself
  #checkov:skip=CKV_AWS_86:No access logging for static files
  #checkov:skip=CKV_AWS_310:One origin; nothing to fail over to
  #checkov:skip=CKV_AWS_374:Served worldwide
  #checkov:skip=CKV2_AWS_47:No WAF (see CKV_AWS_68)
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  comment             = var.domain_name
  aliases             = [var.domain_name]
  default_root_object = "index.html"
  price_class         = "PriceClass_100"

  origin {
    origin_id                = "web"
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }

  default_cache_behavior {
    target_origin_id           = "web"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.web.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.spa.arn
    }
  }

  # Without s3:ListBucket a missing key is a 403 from S3. Only a file of the build can be missing
  # (the function sends every other path to index.html): a tab older than the build before.
  custom_error_response {
    error_code            = 403
    response_code         = 404
    response_page_path    = "/index.html"
    error_caching_min_ttl = 5
  }

  restrictions {
    geo_restriction { restriction_type = "none" }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.web.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

# --- DNS ---

resource "aws_route53_record" "alias" {
  for_each = toset(["A", "AAAA"])

  zone_id = var.zone_id
  name    = var.domain_name
  type    = each.value

  alias {
    name                   = aws_cloudfront_distribution.web.domain_name
    zone_id                = aws_cloudfront_distribution.web.hosted_zone_id
    evaluate_target_health = false
  }
}

output "url" { value = "https://${var.domain_name}" }
output "bucket" { value = aws_s3_bucket.web.id }
output "distribution_id" { value = aws_cloudfront_distribution.web.id }
output "csp" { value = local.csp }
output "objects" {
  description = "Each published path's content type and cache policy."
  value       = { for k, o in merge(aws_s3_object.web, aws_s3_object.page) : k => { content_type = o.content_type, cache_control = o.cache_control } }
}
