# Deploying the API

OpenTofu (`tofu/`) creates the cloud resources:
- On DigitalOcean: a Droplet with a cloud firewall, and a managed OpenSearch cluster.
- On Cloudflare: DNS records, if you give it a zone.

Ansible (`ansible/`) configures the software on a host, which is either that Droplet or a local VM. It also runs tasks against a host: loading fixtures and running the API's tests.

The Cloudflare Worker is still deployed with `npm run build` / `construct.coffee`.

## Tools

- [OpenTofu](https://opentofu.org/docs/intro/install/) 1.13.1, for Droplets. `versions.tf` requires that exact version.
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

Run `ansible-playbook` from `deploy/ansible`, so it picks up `ansible.cfg`.

## A Droplet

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
# region                     = "nyc1"
# disk_multiplier            = "3x"           # 1x, 3x or 6x, for 16 GB or more
# cloudflare_zone_id         = "…"
# dns_name                   = "api-test"
# opensearch_trusted_sources = ["203.0.113.7"]  # empty: reachable from anywhere
```

```bash
tofu apply
```

`tofu apply` writes `deploy/ansible/inventory.yml` (ignored by git), which holds the Droplet's address and the OpenSearch URI, password included. cloud-init has already created `oaw` with your keys. Then configure the Droplet:

```bash
cd ../ansible
ansible-playbook -i inventory.yml site.yml
ansible-playbook -i inventory.yml verify.yml
```

On a Droplet, `site.yml` writes the cluster's URI into `worker/secrets/settings.json` as `index.url`, before building. The cloud firewall replaces ufw.

To remove everything, including the OpenSearch cluster and its data:

```bash
cd deploy/tofu && tofu destroy
```

## A local VM

Use a Linux VM running Ubuntu with systemd. For development, give it:
- 4 GB of memory: 2 GB is enough without OpenSearch.
- 2 GB of disk for fixtures, and about 5 GB for the indexes.

```bash
cd deploy/ansible
cp inventory.local.example.yml inventory.local.yml   # then edit it
ansible-playbook -i inventory.local.yml site.yml
ansible-playbook -i inventory.local.yml verify.yml
```

Hosts in the `local` group also get OpenSearch, installed as a systemd service from the release tarball and listening on `127.0.0.1:9200`. Its security plugin is off, so don't expose it.

Local hosts don't get `worker/secrets/settings.json` written, so connecting the API to an index stays your choice. Either write the settings yourself and rebuild, or set `api_write_settings: true` to write `index_url` (`http://localhost:9200`).

`base` hardens SSH, so the first run on a new VM may need `ansible_user: root`. It gives `oaw` root's keys and then removes root's, so connect as `oaw` afterwards.

## Re-running and variables

`site.yml` can be run again at any time. A run that changes nothing reports `changed=0`. Override variables in the inventory or with `-e`:

| Variable | Default | What it does |
| --- | --- | --- |
| `api_ref` | `develop` | Branch or tag to check out. |
| `api_update` | `false` | Move an existing checkout to `api_ref`. |
| `api_clone` | `true` | `false` uses the checkout already in `api_dir`. |
| `api_dir` | `/home/oaw/api` | Where the API lives. |
| `api_start` | `false` | Run `npm run start` (`node --watch`) in the background and wait for port 4000. |
| `api_write_settings` | `true` (`false` locally) | Write `api_settings`, by default only `index.url`. |
| `api_expose_port` | `false` | Open port 4000 in ufw. |
| `opensearch_version` | `2.9.0` | Release installed on local hosts. A later change doesn't upgrade an existing install. |
| `opensearch_heap` | half the memory, 1g to 31g | JVM heap. |
| `opensearch_data_dir` | packaged default | Separate data directory. |
| `base_ssh_disable_root`, `base_ssh_disable_password`, `base_ufw`, `base_unattended_upgrades` | `true` | The prompts `configure_vm.sh` used to ask. |

## Fixtures

Fixtures are JSON Lines dumps of the API's indexes, about 2 GB in total, which give a development API realistic data. They contain encrypted emails and organisations' data, so keep them on machines you trust.

```bash
ansible-playbook -i inventory.local.yml fixtures.yml --tags get    # download into ~/api/fixtures
ansible-playbook -i inventory.local.yml fixtures.yml --tags load   # load them into the API's index
ansible-playbook -i inventory.local.yml fixtures.yml               # both
```

`get` reads `/fixtures/_meta.json` from `fixtures_url` (default `https://static.oa.works`). It downloads that file and one `<index>.jsonl` per index it lists, overwriting what's there. It fails if the dump hasn't finished. If a source never seems to finish, adding `?clear` to its fixtures URL makes it start again.

`load` puts every file in `~/api/fixtures` into the index of the same name. It needs:
- The API running with `npm run start` (`api_start=true`), so a rebuild reloads it.
- The API in development mode.
- The API configured with an index. **It loads into whatever index the API is configured with.**

It copies `files/fixtures_load.coffee` into `server/src` and rebuilds. Then it waits for the route, triggers the load and prints the count per index. It always removes the loader and rebuilds again, even if an earlier step fails. `-e fixtures_clear=true` empties each index before loading into it.

To generate fixtures from your own instance, add `static.folder` to its settings, rebuild, and call `/fixtures?trigger`.

## Tests

```bash
ansible-playbook -i inventory.local.yml api-tests.yml -e test_file=test.jsonl
```

This calls `http://localhost:4000/test?sheet=<test_file>` on the host, so the API must be running there. The response is saved as `~/api/results/<name>_<timestamp>.json`. Add `-e api_tests_fetch=true` to copy it into this repository's `results/` as well. Without `test_file`, the playbook lists the files it can use.

Test files live in `fixtures/` and are named `test*.jsonl`: one JSON object per line, as in `fixtures/test.jsonl`. The team keeps many more tests in a Google Sheet, so ask before writing new ones.

## Continuous integration

`.github/workflows/infra.yml` runs on pull requests that change `deploy/`:
- It checks OpenTofu's formatting and validates the configuration.
- It lints the playbooks.
- It configures an `ubuntu-26.04` runner as a `local` host with `site.yml`, OpenSearch included.
- It runs `site.yml` a second time and requires `changed=0`.
- It runs `verify.yml`.

## Not covered yet

- pm2 processes, the full settings and secrets, and nginx sites, which live in `api_config`.
- Remote OpenTofu state. State is local, and it contains the OpenSearch password.
- macOS hosts. The old scripts could install on macOS; Ansible targets Linux VMs.
