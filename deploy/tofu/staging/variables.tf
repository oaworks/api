# ../modules/instance/variables.tf describes these. The defaults here are OA.Works' staging: terraform.tfvars can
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
  default = ["~/.ssh/oaworks-deploy-staging.pub"]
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
  type    = list(string)
  default = []
}

variable "cloudflare_account_id" {
  type    = string
  default = "ae5f2c362bc000dcf0deed7b7a6c592d"
}

variable "cloudflare_zone_id" {
  type    = string
  default = "7975d8868057a694b80c8ba0e6890537"
}
