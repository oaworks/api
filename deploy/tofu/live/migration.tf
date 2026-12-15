# Live's resources were in the root module before each environment had a folder.
moved {
  from = digitalocean_droplet.api
  to   = module.instance.digitalocean_droplet.api
}

moved {
  from = digitalocean_firewall.api
  to   = module.instance.digitalocean_firewall.api
}

moved {
  from = digitalocean_database_cluster.opensearch
  to   = module.instance.digitalocean_database_cluster.opensearch
}

moved {
  from = digitalocean_database_firewall.opensearch
  to   = module.instance.digitalocean_database_firewall.opensearch
}

moved {
  from = cloudflare_dns_record.api
  to   = module.instance.cloudflare_dns_record.api
}

moved {
  from = tls_private_key.origin
  to   = module.instance.tls_private_key.origin
}

moved {
  from = tls_cert_request.origin
  to   = module.instance.tls_cert_request.origin
}

moved {
  from = cloudflare_origin_ca_certificate.origin
  to   = module.instance.cloudflare_origin_ca_certificate.origin
}

moved {
  from = cloudflare_workers_route.api
  to   = module.instance.cloudflare_workers_route.api
}

moved {
  from = random_password.worker_index
  to   = module.instance.random_password.worker_index
}

moved {
  from = local_sensitive_file.inventory
  to   = module.instance.local_sensitive_file.inventory
}

# Live's Worker and its key-value store, with users' API keys, are managed by hand now. These make OpenTofu forget
# them. Without them, it would delete both.
removed {
  from = cloudflare_workers_script.api

  lifecycle {
    destroy = false
  }
}

removed {
  from = cloudflare_workers_kv_namespace.api

  lifecycle {
    destroy = false
  }
}
