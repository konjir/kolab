# The konnect-web module (docs/plans/konnect-web.md) publishes a web export as the page needs it:
# each file with its type, what Expo names by content hash cached a year and the page itself never,
# under the Content-Security-Policy that guards the sign-in. Planned against mocked providers, on
# the fixture export in tests/konnect-web/.
mock_provider "aws" {}
mock_provider "aws" {
  alias = "us_east_1"
  override_resource {
    target          = module.konnect_web.aws_acm_certificate.web
    override_during = plan
    values = {
      arn = "arn:aws:acm:us-east-1:747533038441:certificate/mock"
      domain_validation_options = [
        { domain_name = "konnect.konjir.com", resource_record_name = "_a.konnect.konjir.com.", resource_record_type = "CNAME", resource_record_value = "_a.acm-validations.aws." },
      ]
    }
  }
}

run "konnect_web_publishes_the_export" {
  command = plan

  module {
    source = "./tests/konnect-web"
  }

  assert {
    condition     = sort(keys(output.objects)) == sort(["index.html", "metadata.json", "_expo/static/js/web/entry-0123456789abcdef0123456789abcdef.js", "_expo/static/js/web/[name]-0123456789abcdef0123456789abcdef.js", "_expo/static/js/web/+not-found-0123456789abcdef0123456789abcdef.js", "assets/fonts/MaterialSymbols.0123456789abcdef0123456789abcdef.ttf"])
    error_message = "every file of the export is uploaded under its own path, and no dotfile"
  }
  assert {
    condition     = output.objects["index.html"].content_type == "text/html; charset=utf-8" && output.objects["index.html"].cache_control == "no-cache"
    error_message = "the page is HTML, asked for again at every load, so a deploy shows at once"
  }
  assert {
    condition     = alltrue([for f, o in output.objects : o.cache_control == "public, max-age=31536000, immutable" if startswith(f, "_expo/static/") || startswith(f, "assets/")]) && output.objects["metadata.json"].cache_control == "no-cache"
    error_message = "what Expo names by its content's hash is cached a year; nothing else is"
  }
  assert {
    condition     = alltrue([for f, o in output.objects : o.content_type == "text/javascript; charset=utf-8" if endswith(f, ".js")]) && output.objects["assets/fonts/MaterialSymbols.0123456789abcdef0123456789abcdef.ttf"].content_type == "font/ttf"
    error_message = "scripts are served as JavaScript (the page's nosniff refuses anything else) and the icon font as a font"
  }
  assert {
    condition     = output.csp == "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://avatars.githubusercontent.com https://github.com; font-src 'self'; connect-src 'self' https://kolab.konjir.com; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'"
    error_message = "the policy lets scripts from the page's own origin only, none inline, and connections to Kolab alone"
  }
}
