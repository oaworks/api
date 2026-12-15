module "instance" {
  source = "../modules/instance"

  environment = "staging"
  name        = "api-staging"
  domain      = "oaworks.dev"
  # Cloudflare's free certificate doesn't cover bg.api.oaworks.dev.
  hostnames   = { backend = "bg-api.oaworks.dev" }
  worker_name = "paradigm-staging"

  region                     = var.region
  image                      = var.image
  droplet_size               = var.droplet_size
  ssh_key_names              = var.ssh_key_names
  opensearch_version         = var.opensearch_version
  opensearch_size            = var.opensearch_size
  opensearch_node_count      = var.opensearch_node_count
  opensearch_storage_gib     = var.opensearch_storage_gib
  opensearch_trusted_sources = var.opensearch_trusted_sources
  droplet_vpc_inbound_ports  = var.droplet_vpc_inbound_ports
  cloudflare_account_id      = var.cloudflare_account_id
  cloudflare_zone_id         = var.cloudflare_zone_id
}
