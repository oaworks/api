variable "name" {
  description = "Droplet name. The OpenSearch cluster is named after it."
  type        = string
}

variable "region" {
  description = "DigitalOcean region slug, for the Droplet and the OpenSearch cluster."
  type        = string
  default     = "nyc1"
}

variable "image" {
  type    = string
  default = "ubuntu-26-04-x64"
}

variable "memory_gb" {
  description = "Droplet memory in GB."
  type        = number
  default     = 4

  validation {
    condition     = contains([4, 8, 16, 32, 64, 128, 192, 256], var.memory_gb)
    error_message = "Supported sizes: 4, 8, 16, 32, 64, 128, 192, 256."
  }
}

variable "disk_multiplier" {
  description = "Disk size multiplier for Droplets with 16 GB or more. Smaller Droplets always use 1x."
  type        = string
  default     = "1x"

  validation {
    condition     = contains(["1x", "3x", "6x"], var.disk_multiplier)
    error_message = "Options are: 1x, 3x, 6x."
  }
}

variable "ssh_key_names" {
  description = "Names of SSH keys in the DigitalOcean account, given to root and oaw."
  type        = list(string)

  validation {
    condition     = length(var.ssh_key_names) > 0
    error_message = "At least one SSH key is needed to reach the Droplet."
  }
}

variable "opensearch_version" {
  description = "DigitalOcean offers 2.19, 3.3 and 3.6."
  type        = string
  default     = "2.19"
}

variable "opensearch_size" {
  type    = string
  default = "db-s-1vcpu-2gb"
}

variable "opensearch_node_count" {
  type    = number
  default = 1
}

variable "opensearch_trusted_sources" {
  description = "IPv4 addresses or CIDR ranges allowed to reach OpenSearch, alongside the Droplet. Empty leaves the cluster reachable from anywhere."
  type        = list(string)
  default     = []
}

variable "domain" {
  description = "Domain the API runs under, such as \"example.com\". Ansible takes the API's addresses from it."
  type        = string
  default     = null
}

variable "hostnames" {
  description = <<-EOT
    The API's hostnames, as production's follow oa.works: api.<domain> for the Worker, bg.api.<domain>
    for this server through Cloudflare, test.api.<domain> for this server directly, for requests longer
    than Cloudflare's 100 seconds, and static.<domain>. Cloudflare's free certificate only covers the
    proxied names, backend and static, if they sit directly under its zone, such as bg-api.example.com.
  EOT
  type = object({
    api     = optional(string)
    backend = optional(string)
    test    = optional(string)
    static  = optional(string)
  })
  default = {}
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone that holds the hostnames. Null creates no DNS records or certificate."
  type        = string
  default     = null
}
