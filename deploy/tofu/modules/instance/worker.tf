# The Worker that serves api.<domain>. It hands the requests it can't serve on to api.<domain>'s DNS record, the
# Droplet. The Worker and its key-value store are made by hand: uploading a Worker replaces any other of that name,
# so a mistake here could overwrite production's, and creating one needs a token that can edit every Worker.
locals {
  worker = var.cloudflare_account_id != null && var.cloudflare_zone_id != null
}

resource "cloudflare_workers_route" "api" {
  count   = local.worker ? 1 : 0
  zone_id = var.cloudflare_zone_id
  pattern = "${local.hostnames.api}/*"
  script  = var.worker_name
}

# The Worker's login to OpenSearch at idx.<domain>.
resource "random_password" "worker_index" {
  count   = local.worker ? 1 : 0
  length  = 40
  special = false
}
