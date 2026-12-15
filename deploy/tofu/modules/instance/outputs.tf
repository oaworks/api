output "droplet_ipv4" {
  value = digitalocean_droplet.api.ipv4_address
}

output "droplet_ipv6" {
  value = digitalocean_droplet.api.ipv6_address
}

output "ssh" {
  value = "ssh oaw@${digitalocean_droplet.api.ipv4_address}"
}

output "opensearch_host" {
  value = digitalocean_database_cluster.opensearch.host
}

output "opensearch_uri" {
  value     = digitalocean_database_cluster.opensearch.uri
  sensitive = true
}
