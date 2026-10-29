resource "local_sensitive_file" "inventory" {
  filename        = "${path.module}/../ansible/inventory.yml"
  file_permission = "0600"

  content = yamlencode({
    droplet = {
      hosts = {
        (var.name) = {
          ansible_host = digitalocean_droplet.api.ipv4_address
          ansible_user = "oaw"
          index_url    = digitalocean_database_cluster.opensearch.uri
        }
      }
    }
  })
}
