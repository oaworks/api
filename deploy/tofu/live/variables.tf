# ../modules/instance/variables.tf describes these, and has their defaults.
variable "region" {
  type    = string
  default = null
}

variable "image" {
  type    = string
  default = null
}

variable "droplet_size" {
  type    = string
  default = null
}

variable "ssh_key_names" {
  type = list(string)
}

variable "opensearch_version" {
  type    = string
  default = null
}

variable "opensearch_size" {
  type    = string
  default = null
}

variable "opensearch_node_count" {
  type    = number
  default = null
}

variable "opensearch_storage_gib" {
  type    = number
  default = null
}

variable "opensearch_trusted_sources" {
  type    = list(string)
  default = null
}

variable "droplet_vpc_inbound_ports" {
  type    = list(string)
  default = null
}

variable "cloudflare_account_id" {
  type    = string
  default = null
}

variable "cloudflare_zone_id" {
  type    = string
  default = null
}

variable "hostnames" {
  type = object({
    api     = optional(string)
    backend = optional(string)
    static  = optional(string)
    index   = optional(string)
    test    = optional(string)
  })
  default = null
}
