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
  name       = var.name
  region     = var.region
  size       = local.droplet_sizes[var.memory_gb]
  image      = var.image
  backups    = true
  ipv6       = true
  monitoring = true
  ssh_keys   = [for key in data.digitalocean_ssh_key.operators : key.id]

  user_data = templatefile("${path.module}/cloud-init.yaml", {
    ssh_public_keys = [for key in data.digitalocean_ssh_key.operators : key.public_key]
  })

  # Changing any of these would replace the Droplet and lose what's on its disk.
  # cloud-init only bootstraps; Ansible manages the host after that. A Droplet
  # created before monitoring was set needs its metrics agent installed by hand.
  lifecycle {
    ignore_changes = [user_data, ssh_keys, monitoring]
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

  storage_size_mib = var.opensearch_storage_gib == null ? null : var.opensearch_storage_gib * 1024

  # Destroying the cluster deletes its data. Renaming the instance would
  # replace it, so any plan that destroys it fails instead.
  lifecycle {
    prevent_destroy = true
  }
}

# Everyone else reaches the cluster through nginx, at idx.<domain>.
resource "digitalocean_database_firewall" "opensearch" {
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

locals {
  hostnames = var.domain == null ? null : {
    api     = coalesce(var.hostnames.api, "api.${var.domain}")
    backend = coalesce(var.hostnames.backend, "bg.api.${var.domain}")
    static  = coalesce(var.hostnames.static, "static.${var.domain}")
    index   = coalesce(var.hostnames.index, "idx.${var.domain}")
    test    = coalesce(var.hostnames.test, "test.api.${var.domain}")
  }

  # test reaches the Droplet directly, so requests can outlast Cloudflare's 100 seconds, as production's does.
  proxied = ["api", "backend", "static", "index"]

  dns_records = var.cloudflare_zone_id == null ? {} : merge([
    for name in concat(local.proxied, ["test"]) : {
      for type, address in { A = digitalocean_droplet.api.ipv4_address, AAAA = digitalocean_droplet.api.ipv6_address } :
      "${name}-${type}" => { name = name, type = type, address = address }
    }
  ]...)
}

resource "cloudflare_dns_record" "api" {
  for_each = local.dns_records

  zone_id = var.cloudflare_zone_id
  name    = local.hostnames[each.value.name]
  type    = each.value.type
  content = each.value.address
  ttl     = 1
  proxied = contains(local.proxied, each.value.name)

  lifecycle {
    precondition {
      condition     = var.domain != null
      error_message = "Set domain, which the hostnames follow."
    }
  }
}

# nginx serves the proxied names with a certificate that only Cloudflare trusts, as production does.
resource "tls_private_key" "origin" {
  count     = var.cloudflare_zone_id == null ? 0 : 1
  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_cert_request" "origin" {
  count           = var.cloudflare_zone_id == null ? 0 : 1
  private_key_pem = tls_private_key.origin[0].private_key_pem
  dns_names       = [for name in local.proxied : local.hostnames[name]]

  subject {
    common_name = local.hostnames.backend
  }
}

resource "cloudflare_origin_ca_certificate" "origin" {
  count              = var.cloudflare_zone_id == null ? 0 : 1
  csr                = tls_cert_request.origin[0].cert_request_pem
  request_type       = "origin-rsa"
  requested_validity = 5475

  # Cloudflare reads the hostnames back sorted, and any other order would replace the certificate.
  hostnames = sort([for name in local.proxied : local.hostnames[name]])
}

# nginx only takes the visitor's address from CF-Connecting-IP on requests from these addresses.
data "cloudflare_ip_ranges" "cloudflare" {
  count = var.cloudflare_zone_id == null ? 0 : 1
}
