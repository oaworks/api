variable "name" {
  description = "Droplet name. The OpenSearch cluster is named after it."
  type        = string
}

variable "region" {
  description = "DigitalOcean region slug, for the Droplet and the OpenSearch cluster."
  type        = string
  default     = "nyc3"
}

variable "image" {
  type    = string
  default = "ubuntu-22-04-x64"
}

variable "memory_gb" {
  description = "Droplet memory in GB."
  type        = number
  default     = 8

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
  description = "The OpenSearch cluster's node size. DigitalOcean's API lists them under options.opensearch at /v2/databases/options."
  type        = string
  default     = "db-s-4vcpu-8gb"
}

variable "opensearch_node_count" {
  type    = number
  default = 1
}

variable "opensearch_storage_gib" {
  description = "The OpenSearch cluster's storage, within the range DigitalOcean allows for opensearch_size. Unset, DigitalOcean chooses it."
  type        = number
  default     = null
}

variable "opensearch_trusted_sources" {
  description = "IPv4 addresses or CIDR ranges also allowed to reach the OpenSearch cluster directly, besides the Droplet."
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
    for this server, static.<domain>, idx.<domain> for OpenSearch, and test.api.<domain> for this server
    without Cloudflare. Cloudflare's free certificate only covers backend, static and index if they sit
    directly under its zone, such as bg-api.example.com. test has a Let's Encrypt certificate instead.
  EOT
  type = object({
    api     = optional(string)
    backend = optional(string)
    static  = optional(string)
    index   = optional(string)
    test    = optional(string)
  })
  default = {}
}

variable "cloudflare_account_id" {
  description = "Cloudflare account that runs the Worker at api.<domain>, with cloudflare_zone_id. Null sets up no Worker."
  type        = string
  default     = null
}

variable "worker_name" {
  description = "The Worker's name in the Cloudflare account, name by default. Production's are paradigm (live) and paradigm_b (dev)."
  type        = string
  default     = null
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone that holds the hostnames. Null creates no DNS records or certificate."
  type        = string
  default     = null
}
