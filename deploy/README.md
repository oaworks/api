# Deploying the API

OpenTofu (`tofu/`) creates the cloud resources:
- On DigitalOcean: a Droplet with a cloud firewall, and a managed OpenSearch cluster.
- On Cloudflare: DNS records, if you give it a zone.

Ansible (`ansible/`) configures the software on the Droplet.

The Cloudflare Worker is still deployed with `npm run build` / `construct.coffee`.

## Tools

- [OpenTofu](https://opentofu.org/docs/intro/install/) 1.13.1. `versions.tf` requires that exact version.
- Python 3.12 or later. Install Ansible's pinned versions with either of these:

  ```bash
  pipx install ansible-core==2.21.5 && pipx inject --include-apps ansible-core ansible-lint==26.10.1
  # or, in a virtualenv:
  pip install -r deploy/ansible/requirements.txt
  ```

  Then install the collections:

  ```bash
  ansible-galaxy collection install -r deploy/ansible/requirements.yml
  ```

## Create an instance

```bash
cd deploy/tofu
export DIGITALOCEAN_TOKEN=…
export CLOUDFLARE_API_TOKEN=…   # only needed with cloudflare_zone_id
tofu init
```

Put your settings in `terraform.tfvars`, which git ignores:

```hcl
name          = "api-test"
ssh_key_names = ["jp laptop"]   # names of keys in the DigitalOcean account
memory_gb     = 8               # 4, 8, 16, 32, 64, 128, 192 or 256
# disk_multiplier            = "3x"           # 1x, 3x or 6x, for 16 GB or more
# cloudflare_zone_id         = "…"
# dns_name                   = "api-test"
# opensearch_trusted_sources = ["203.0.113.7"]  # empty: reachable from anywhere
```

```bash
tofu apply
```

`tofu apply` writes `deploy/ansible/inventory.yml` (ignored by git), which holds the Droplet's address and the OpenSearch URI, password included. Then configure the Droplet:

```bash
cd ../ansible
ansible-playbook -i inventory.yml site.yml
ansible-playbook -i inventory.yml verify.yml
```

`site.yml` can be run again at any time. A run that changes nothing reports `changed=0`.

Useful variables, passed with `-e`:
- `api_ref`: the branch to check out. The default is `develop`.
- `api_update=true`: move an existing checkout to `api_ref`.
- `api_start=true`: run `npm run start` and wait for port 4000.

To remove everything, including the OpenSearch cluster and its data:

```bash
cd deploy/tofu && tofu destroy
```

## What isn't covered yet

- pm2 processes, the full settings and secrets, and nginx sites, which live in `api_config`.
- Remote OpenTofu state. State is local, and it contains the OpenSearch password.
