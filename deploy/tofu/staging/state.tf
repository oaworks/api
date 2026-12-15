# The state is kept in a DigitalOcean Spaces bucket, so tofu can run from any machine, and each environment
# has its own file there. It holds the OpenSearch password and the Origin certificate's key, so OpenTofu
# encrypts it with state_passphrase. Without the passphrase, the state can't be read.
terraform {
  backend "s3" {
    endpoints = {
      s3 = "https://${var.state_region}.digitaloceanspaces.com"
    }
    bucket       = var.state_bucket
    key          = "api-staging/terraform.tfstate"
    region       = "us-east-1"
    use_lockfile = true

    skip_credentials_validation = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    skip_s3_checksum            = true
  }

  encryption {
    key_provider "pbkdf2" "state" {
      passphrase = var.state_passphrase
    }

    method "aes_gcm" "state" {
      keys = key_provider.pbkdf2.state
    }

    state {
      method   = method.aes_gcm.state
      enforced = true
    }

    plan {
      method   = method.aes_gcm.state
      enforced = true
    }
  }
}

variable "state_bucket" {
  description = "Spaces bucket that keeps every environment's state."
  type        = string
}

variable "state_region" {
  description = "The bucket's region."
  type        = string
  default     = "nyc3"
}

variable "state_passphrase" {
  description = "Encrypts the state. At least 16 characters: keep it in 1Password."
  type        = string
  sensitive   = true
}
