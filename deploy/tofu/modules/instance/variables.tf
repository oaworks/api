variable "environment" {
  description = "Which API this instance runs, live or staging. Ansible refuses to deploy any other to it."
  type        = string

  validation {
    condition     = contains(["live", "staging"], var.environment)
    error_message = "environment must be live or staging."
  }
}

variable "name" {
  description = "Droplet name. The OpenSearch cluster is named after it."
  type        = string
}

variable "domain" {
  description = "Domain the API runs under, such as \"example.com\". Ansible takes the API's addresses from it."
  type        = string
}

variable "worker_name" {
  description = "The Worker at api.<domain>, which must exist already, with a key-value store bound to it as Paradigm."
  type        = string
}

variable "region" {
  description = "DigitalOcean region slug, for the Droplet and the OpenSearch cluster."
  type        = string
  default     = "nyc3"
  nullable    = false
}

variable "image" {
  type     = string
  default  = "ubuntu-22-04-x64"
  nullable = false
}

variable "droplet_size" {
  description = "DigitalOcean Droplet size slug. List them with `doctl compute size list` or the API's /v2/sizes."
  type        = string
  default     = "s-8vcpu-16gb-480gb-intel"
  nullable    = false
}

variable "ssh_public_key_files" {
  description = "Files on this machine with the SSH public keys to give root and oaw. Each key must be in the DigitalOcean account, under any name."
  type        = list(string)

  validation {
    condition     = length(var.ssh_public_key_files) > 0
    error_message = "At least one SSH key is needed to reach the Droplet."
  }

  validation {
    condition     = alltrue([for path in var.ssh_public_key_files : can(regex("^(ssh|ecdsa|sk)-\\S+ \\S+", file(pathexpand(path))))])
    error_message = "Each must be a file that holds an SSH public key. To make one from its private key: ssh-keygen -y -f <private key> > <private key>.pub"
  }
}

variable "opensearch_version" {
  description = "DigitalOcean offers 2.19, 3.3 and 3.6."
  type        = string
  default     = "2.19"
  nullable    = false
}

variable "opensearch_size" {
  description = "The OpenSearch cluster's node size. DigitalOcean's API lists them under options.opensearch at /v2/databases/options."
  type        = string
  default     = "db-s-4vcpu-8gb"
  nullable    = false
}

variable "opensearch_node_count" {
  type     = number
  default  = 1
  nullable = false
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
  nullable    = false
}

variable "droplet_vpc_inbound_ports" {
  description = "TCP ports on the Droplet also open to the rest of its VPC, such as a tunnel other machines in the VPC use. Empty opens none."
  type        = list(string)
  default     = []
  nullable    = false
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
  default  = {}
  nullable = false
}

variable "cloudflare_account_id" {
  description = "Cloudflare account that runs the Worker at api.<domain>, with cloudflare_zone_id. Null sets up no Worker."
  type        = string
  default     = null
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone that holds the hostnames. Null creates no DNS records or certificate."
  type        = string
  default     = null
}
