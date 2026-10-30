resource "local_sensitive_file" "inventory" {
  filename        = "${path.module}/../ansible/inventory.yml"
  file_permission = "0600"

  # Leaves out unset variables, so Ansible's defaults apply.
  content = yamlencode({
    droplet = {
      hosts = {
        (var.name) = {
          for name, value in {
            ansible_host           = digitalocean_droplet.api.ipv4_address
            ansible_user           = "oaw"
            index_url              = digitalocean_database_cluster.opensearch.uri
            api_domain             = var.domain
            api_hostnames          = local.hostnames
            api_origin_certificate = one(cloudflare_origin_ca_certificate.origin[*].certificate)
            api_origin_key         = one(tls_private_key.origin[*].private_key_pem)
          } : name => value if value != null
        }
      }
    }
  })
}
