# OA.Works API

The OA.Works API, built on the Paradigm framework. It runs as a Cloudflare Worker, backed by a Node server that does the long-running and scheduled work. Its data is in OpenSearch. The Worker and the server are both built from the CoffeeScript in this repository.

## Layout

- `worker/src`: the API. It's built into the Worker, and into the server too.
- `server/src`: code that only the server runs, such as its HTTP server and file conversions.
- `client`: scripts for browsers.
- `construct.coffee`: the build.
- `deploy`: OpenTofu and Ansible, for creating and configuring hosts. See [deploy/README.md](deploy/README.md).

## Building and running it locally

You need Node.js 24.

```bash
npm install
npm run build   # builds worker/dist and server/dist
npm start       # runs the server on http://localhost:4000, and restarts it after each build
```

The build reads its settings from JSON files in `worker/secrets` and `server/secrets`, which git ignores. Each file becomes a global: `worker/secrets/settings.json` becomes `SECRETS_SETTINGS`, the API's settings (`S`). On the server, `server/secrets/server.json` overrides them. Without any settings, the build makes a demo version.

If `secrets/construct.json` exists, every build also deploys the Worker to the Cloudflare account it names.

For a development VM with OpenSearch, see "A local VM" in [deploy/README.md](deploy/README.md).

## Creating a new instance under a new domain

An instance here is a DigitalOcean Droplet running the API's server under pm2, with a managed OpenSearch cluster and a DNS record, `bg.api.<domain>`. These steps use `example.com`.

You need:
- **DigitalOcean:** an API token, and your SSH key added to the account.
- **Cloudflare:** the zone that holds `example.com`, its zone ID, and an API token that can edit the zone's DNS.
- **1Password:** a vault with the API's secrets, a service account token that can read it, and the `op` CLI on your machine.
- **OpenTofu and Ansible:** see "Tools" in [deploy/README.md](deploy/README.md).

### 1. Put the secrets in 1Password

The vault needs an API Credential item for each secret, titled after the file and key it fills, with the value in its `credential` field. To list the items a live API needs:

```bash
grep -o '}}/[^/]*/credential' deploy/ansible/roles/api/defaults/main/api_files.yml | cut -d/ -f2 | grep -v '^dev\.' | sort -u
```

`settings.encrypt.salt` and `settings.encrypt.iv` encrypt the email addresses the API stores. To read data copied from production, they must be production's.

### 2. Create the Droplet, OpenSearch and DNS

```bash
cd deploy/tofu
cat > terraform.tfvars <<'EOF'
name               = "example-api"
ssh_key_names      = ["my laptop"]
memory_gb          = 8
domain             = "example.com"
cloudflare_zone_id = "…"
EOF
export DIGITALOCEAN_TOKEN=… CLOUDFLARE_API_TOKEN=…
tofu init
tofu apply
```

This creates `bg.api.example.com`, and writes `deploy/ansible/inventory.yml` with the Droplet's address, the OpenSearch URI and the domain.

### 3. Choose what to run

Put these in `deploy/ansible/group_vars/all/overrides.yml`, which git ignores:

```yaml
api_env: live
api_onepassword_vault: Example Secrets   # the vault from step 1
api_files_overrides:
  server/secrets/server.json:
    kv: false   # no key-value store, until the Worker serves api.example.com/kv
  worker/secrets/settings.json:
    bg: ""      # the build pings this, and fails until bg.api.example.com answers over HTTPS
```

To deploy from a fork or a private repository, set `api_repo`, `api_ref` and `api_repo_key` too. See "Which repository hosts clone" in [deploy/README.md](deploy/README.md).

### 4. Configure the Droplet and start the API

```bash
export OP_SERVICE_ACCOUNT_TOKEN=…
cd deploy/ansible
ansible-playbook -i inventory.yml site.yml
ansible-playbook -i inventory.yml verify.yml
```

The API listens only on the Droplet's own `localhost`, on port 3000 for live and 4000 for dev. To check it from your machine:

```bash
ssh -L 3000:localhost:3000 oaw@<the Droplet's address>
curl http://localhost:3000/status   # in another terminal
```

### 5. Deploy new versions

Push to `api_ref`, then run `site.yml` again. It builds the new commit beside the running one, then switches to it with no downtime. A run with nothing new changes nothing.

### Not automated yet

- **nginx and TLS for `bg.api.example.com`,** so that the server can be reached from outside the Droplet.
- **The Cloudflare Worker for `api.example.com`,** which `npm run build` deploys from `secrets/construct.json`.
- **Loading data,** because `fixtures.yml` only loads into local VMs so far, and scheduled jobs.

### Removing it

See the end of "A Droplet" in [deploy/README.md](deploy/README.md). OpenTofu refuses to delete the OpenSearch cluster, so that its data isn't lost by accident.
