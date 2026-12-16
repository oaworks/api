# ../modules/instance/variables.tf describes these. The defaults here are OA.Works' live: terraform.tfvars can
# override them, and null means the module's own default.
variable "region" {
  type    = string
  default = "nyc3"
}

variable "image" {
  type    = string
  default = null
}

variable "droplet_size" {
  type    = string
  default = "s-8vcpu-16gb-480gb-intel"
}

variable "ssh_public_key_files" {
  type    = list(string)
  default = ["~/.ssh/oaworks-deploy-production.pub"]
}

variable "opensearch_version" {
  type    = string
  default = "2.19"
}

variable "opensearch_size" {
  type    = string
  default = "gd-8vcpu-32gb-intel"
}

variable "opensearch_node_count" {
  type    = number
  default = 1
}

variable "opensearch_storage_gib" {
  type    = number
  default = 1000
}

variable "opensearch_trusted_sources" {
  type    = list(string)
  default = []
}

variable "droplet_vpc_inbound_ports" {
  description = "TCP ports on the Droplet also open to the rest of its VPC. Set it in terraform.tfvars, with [] for none. It has no default, so that a missing terraform.tfvars can't close a port."
  type        = list(string)
}

variable "cloudflare_account_id" {
  type    = string
  default = "ae5f2c362bc000dcf0deed7b7a6c592d"
}

variable "cloudflare_zone_id" {
  type    = string
  default = "0a4745443597567116a52e2b35b4ee5c"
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
