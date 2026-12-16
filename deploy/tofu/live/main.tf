module "instance" {
  source = "../modules/instance"

  environment = "live"
  name        = "oix-api"
  domain      = "oa.works"
  worker_name = "paradigm"

  region                     = var.region
  image                      = var.image
  droplet_size               = var.droplet_size
  ssh_public_key_files       = var.ssh_public_key_files
  opensearch_version         = var.opensearch_version
  opensearch_size            = var.opensearch_size
  opensearch_node_count      = var.opensearch_node_count
  opensearch_storage_gib     = var.opensearch_storage_gib
  opensearch_trusted_sources = var.opensearch_trusted_sources
  droplet_vpc_inbound_ports  = var.droplet_vpc_inbound_ports
  cloudflare_account_id      = var.cloudflare_account_id
  cloudflare_zone_id         = var.cloudflare_zone_id
  hostnames                  = var.hostnames
}
