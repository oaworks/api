output "droplet_ipv4" {
  value = module.instance.droplet_ipv4
}

output "droplet_ipv6" {
  value = module.instance.droplet_ipv6
}

output "ssh" {
  value = module.instance.ssh
}

output "opensearch_host" {
  value = module.instance.opensearch_host
}

output "opensearch_uri" {
  value     = module.instance.opensearch_uri
  sensitive = true
}
