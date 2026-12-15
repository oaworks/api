resource "local_sensitive_file" "inventory" {
  filename        = "${path.module}/../../../ansible/inventory.${var.environment}.yml"
  file_permission = "0600"

  # Leaves out unset variables, so Ansible's defaults apply.
  content = yamlencode({
    droplet = { children = { (var.environment) = {} } }
    (var.environment) = {
      hosts = {
        (var.name) = {
          for name, value in {
            ansible_host           = digitalocean_droplet.api.ipv4_address
            ansible_user           = "oaw"
            api_env                = var.environment
            api_domain             = var.domain
            api_hostnames          = local.hostnames
            api_origin_certificate = one(cloudflare_origin_ca_certificate.origin[*].certificate)
            api_origin_key         = one(tls_private_key.origin[*].private_key_pem)
            api_cloudflare_ip_ranges = var.cloudflare_zone_id == null ? null : concat(
              data.cloudflare_ip_ranges.cloudflare[0].ipv4_cidrs,
              data.cloudflare_ip_ranges.cloudflare[0].ipv6_cidrs,
            )
            api_worker = local.worker ? {
              account_id     = var.cloudflare_account_id
              name           = var.worker_name
              index_password = random_password.worker_index[0].result
            } : null
            api_opensearch = {
              host     = digitalocean_database_cluster.opensearch.host
              port     = digitalocean_database_cluster.opensearch.port
              user     = digitalocean_database_cluster.opensearch.user
              password = digitalocean_database_cluster.opensearch.password
            }
          } : name => value if value != null
        }
      }
    }
  })
}
