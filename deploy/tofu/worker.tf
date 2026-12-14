# The Worker that serves api.<domain>, as production's does. It hands the requests it can't serve on to
# api.<domain>'s DNS record, the Droplet. The API's build uploads its code and secrets (the api role's
# worker tasks), so OpenTofu creates it once, with placeholder code, and then leaves it alone.
locals {
  worker               = var.cloudflare_account_id != null && var.cloudflare_zone_id != null
  environment_suffixes = { live = "", dev = "_b", staging = "_staging" }
  worker_name          = coalesce(var.worker_name, var.environment == null ? var.name : "paradigm${local.environment_suffixes[var.environment]}")
}

resource "cloudflare_workers_kv_namespace" "api" {
  count      = local.worker ? 1 : 0
  account_id = var.cloudflare_account_id
  title      = local.worker_name
}

resource "cloudflare_workers_script" "api" {
  count       = local.worker ? 1 : 0
  account_id  = var.cloudflare_account_id
  script_name = local.worker_name
  # The provider reads any other name back as script, and fails the apply.
  body_part = "script"
  content   = "addEventListener('fetch', event => event.respondWith(new Response('The API is not deployed yet.', { status: 503 })))"

  # The API's kv setting names the binding: Paradigm, in production's live settings.
  bindings = [{
    type         = "kv_namespace"
    name         = "Paradigm"
    namespace_id = cloudflare_workers_kv_namespace.api[0].id
  }]

  lifecycle {
    ignore_changes = all

    precondition {
      condition     = var.domain != null
      error_message = "Set domain, which the Worker's hostname follows."
    }
  }
}

resource "cloudflare_workers_route" "api" {
  count   = local.worker ? 1 : 0
  zone_id = var.cloudflare_zone_id
  pattern = "${local.hostnames.api}/*"
  script  = cloudflare_workers_script.api[0].script_name
}

# The Worker's login to OpenSearch at idx.<domain>.
resource "random_password" "worker_index" {
  count   = local.worker ? 1 : 0
  length  = 40
  special = false
}
