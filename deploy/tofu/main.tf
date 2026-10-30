locals {
  disk_prefix = {
    "1x" = "m"
    "3x" = "m3"
    "6x" = "m6"
  }[var.disk_multiplier]

  droplet_sizes = {
    4   = "s-2vcpu-4gb"
    8   = "s-4vcpu-8gb"
    16  = "${local.disk_prefix}-2vcpu-16gb"
    32  = "${local.disk_prefix}-4vcpu-32gb"
    64  = "${local.disk_prefix}-8vcpu-64gb"
    128 = "${local.disk_prefix}-16vcpu-128gb"
    192 = "${local.disk_prefix}-24vcpu-192gb"
    256 = "${local.disk_prefix}-32vcpu-256gb"
  }
}

data "digitalocean_ssh_key" "operators" {
  for_each = toset(var.ssh_key_names)
  name     = each.value
}

resource "digitalocean_droplet" "api" {
  name     = var.name
  region   = var.region
  size     = local.droplet_sizes[var.memory_gb]
  image    = var.image
  ipv6     = true
  ssh_keys = [for key in data.digitalocean_ssh_key.operators : key.id]

  user_data = templatefile("${path.module}/cloud-init.yaml", {
    ssh_public_keys = [for key in data.digitalocean_ssh_key.operators : key.public_key]
  })

  # Changing either would replace the Droplet and lose what's on its disk.
  # cloud-init only bootstraps; Ansible manages the host after that.
  lifecycle {
    ignore_changes = [user_data, ssh_keys]
  }
}

resource "digitalocean_firewall" "api" {
  name        = var.name
  droplet_ids = [digitalocean_droplet.api.id]

  dynamic "inbound_rule" {
    for_each = ["22", "80", "443"]
    content {
      protocol         = "tcp"
      port_range       = inbound_rule.value
      source_addresses = ["0.0.0.0/0", "::/0"]
    }
  }

  dynamic "outbound_rule" {
    for_each = ["tcp", "udp"]
    content {
      protocol              = outbound_rule.value
      port_range            = "1-65535"
      destination_addresses = ["0.0.0.0/0", "::/0"]
    }
  }

  outbound_rule {
    protocol              = "icmp"
    destination_addresses = ["0.0.0.0/0", "::/0"]
  }
}

resource "digitalocean_database_cluster" "opensearch" {
  name       = "${var.name}-opensearch"
  engine     = "opensearch"
  version    = var.opensearch_version
  size       = var.opensearch_size
  region     = var.region
  node_count = var.opensearch_node_count

  # Destroying the cluster deletes its data. Renaming the instance would
  # replace it, so any plan that destroys it fails instead.
  lifecycle {
    prevent_destroy = true
  }
}

resource "digitalocean_database_firewall" "opensearch" {
  count      = length(var.opensearch_trusted_sources) > 0 ? 1 : 0
  cluster_id = digitalocean_database_cluster.opensearch.id

  rule {
    type  = "droplet"
    value = digitalocean_droplet.api.id
  }

  dynamic "rule" {
    for_each = var.opensearch_trusted_sources
    content {
      type  = "ip_addr"
      value = rule.value
    }
  }
}

resource "cloudflare_dns_record" "api" {
  for_each = var.cloudflare_zone_id == null ? {} : {
    A    = digitalocean_droplet.api.ipv4_address
    AAAA = digitalocean_droplet.api.ipv6_address
  }

  zone_id = var.cloudflare_zone_id
  name    = "${var.dns_name}.${var.domain}"
  type    = each.key
  content = each.value
  ttl     = 1
  proxied = var.dns_proxied

  lifecycle {
    precondition {
      condition     = var.domain != null
      error_message = "Set domain, which the DNS records are named in."
    }
  }
}
