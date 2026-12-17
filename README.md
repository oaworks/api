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
npm start       # runs the server on http://127.0.0.1:4000, and restarts it after each build
```

The build reads its settings from JSON files in `worker/secrets` and `server/secrets`, which git ignores. Each file becomes a global: `worker/secrets/settings.json` becomes `SECRETS_SETTINGS`, the API's settings (`S`). On the server, `server/secrets/server.json` overrides them. Without any settings, the build makes a demo version.

If `secrets/construct.json` exists, every build also deploys the Worker to the Cloudflare account it names.

For a development VM with OpenSearch, see "A local VM" in [deploy/README.md](deploy/README.md).

## Tests

```bash
npm install
npm test
```

Tests fake every outside request, so they need neither the network nor OpenSearch.

They run on every pull request, which gets a comment for each failure: see [docs/continuous-integration.md](docs/continuous-integration.md).

## Deploying OA.Works' live and staging

Their settings are this repository's defaults. You need the environment's tokens and its state's passphrase, and your own SSH key for it at `~/.ssh/oaworks-deploy-production` or `~/.ssh/oaworks-deploy-staging`. Live also needs its `droplet_vpc_inbound_ports` in `deploy/tofu/live/terraform.tfvars`. Set up your machine, inventory included, with "Running from another machine" in [deploy/README.md](deploy/README.md). Then deploy `main`, or try a branch on staging:

```bash
cd deploy/ansible
ansible-playbook -i inventory.live.yml site.yml
ansible-playbook -i inventory.staging.yml site.yml -e api_ref=my-branch
```

## Creating a new instance under a new domain

An instance here is a DigitalOcean Droplet running the API's server under pm2 behind nginx, with a managed OpenSearch cluster, served through Cloudflare at `bg.api.<domain>`. These steps use `example.com`.

You need:
- **DigitalOcean:** an API token, your SSH key added to the account, and a private Spaces bucket, with versioning on, and an access key for it. OpenTofu keeps its state there, so that any machine can deploy.
- **Cloudflare:** the zone that holds `example.com`, with its SSL/TLS encryption mode set to "Full (strict)". You need its zone ID, its account's ID, and a Worker named `paradigm` with a key-value store, both made by hand, and an API token for each of OpenTofu and Ansible. See "The Worker" in [deploy/README.md](deploy/README.md).
- **1Password:** a vault with an item holding the API's secrets, a service account token that can read the vault, and the `op` CLI on your machine. Step 3 names its account, vault and item.
- **OpenTofu and Ansible:** see "Tools" in [deploy/README.md](deploy/README.md).

### 1. Put the secrets in 1Password

Make one item in the vault for the instance, of any category, with a field for each secret. Fields outside any section fill `settings.json`. Each section fills the settings file of the same name, or `settings.json`'s `encrypt`. A live API reads these:

| Section | Fields |
| --- | --- |
| none | `root_email`, the root user's email address, and `environment`, a text field with the value `live` |
| `encrypt` | `salt` and `iv`, which encrypt the email addresses the API stores. To read data copied from production, they must be production's. |
| `report` | `orgs_sheet`: a Google Sheet's ID |
| `mail` | `apikey`: Mailgun's |
| `zenodo` | `token` and `sandbox` |
| `doaj`, `google`, `oadoi` and `openalex` | `apikey` |
| `openai` | `key`, for extracting grant IDs |
| `construct` | `api_token`, for deploying the Worker: a Cloudflare API token that can edit the Worker |
| `nginx.htpasswd` | a field for each login to OpenSearch at `idx.example.com`: its label is the username, and its value the password |

A dev API deposits to Zenodo's sandbox, with `sandbox`. A live API deposits to Zenodo itself, with `token`, unless the request to `/deposit` has `demo=true`, as a query parameter or as a form field alongside the file; then it uses the sandbox too. The ShareYourPaper embed sends `demo=true` when it's created with `shareyourpaper({demo: true, …})`, or when its page's address contains `/demo` on an OA.Works domain. To send every deposit to the sandbox, as staging does, set `always_sandbox: true` for `worker/secrets/zenodo.json` in `api_files_overrides`. To be sure nothing reaches Zenodo itself, leave `token` empty: a deposit that wouldn't go to the sandbox then stops with "No Zenodo credentials available". A demo deposit is still saved in the `deposits` index, with `demo` set, and still sends the usual emails.

A dev API also reads `kv`, `bg` and `limiter` outside any section, and `kv` in `server`.

Ansible hashes the logins' passwords into nginx's htpasswd file. Production's logins are kept only as hashes, so the instance that replaces it needs a new password for each.

### 2. Create the Droplet, OpenSearch and DNS

In `deploy/tofu/live`, change `name` to `example-api` and `domain` to `example.com` in `main.tf`, and `key` to `example-api/terraform.tfstate` in `state.tf`. Commit them. The other defaults, in `state.tf` and `variables.tf`, are OA.Works' own, so set yours in `terraform.tfvars`, which git ignores, then run:

```bash
cd deploy/tofu/live
cat > terraform.tfvars <<'EOF'
state_bucket              = "example-tofu-state"
ssh_public_key_files      = ["~/.ssh/id_rsa.pub"]
cloudflare_zone_id        = "…"
cloudflare_account_id     = "…"
droplet_vpc_inbound_ports = []
opensearch_size           = "db-s-4vcpu-8gb"
opensearch_storage_gib    = null   # DigitalOcean chooses
EOF
export DIGITALOCEAN_TOKEN=… CLOUDFLARE_API_TOKEN=…
export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…   # the Spaces access key
export TF_VAR_state_passphrase=…   # encrypts the state: at least 16 characters, kept in 1Password
tofu init
tofu apply
```

For the other settings, see "Your own instance" in [deploy/README.md](deploy/README.md).

This creates DNS records for `bg.api.example.com`, `static.example.com` and `idx.example.com`, which go through Cloudflare. It also creates a Cloudflare Origin certificate for nginx. It writes all this into `deploy/ansible/inventory.live.yml`, with the Droplet's address and the OpenSearch cluster's details.

Playbooks that could change or delete the Droplet's data, such as `fixtures.yml`, refuse to run on it unless you allow them. See "Destructive playbooks" in [deploy/README.md](deploy/README.md).

Cloudflare's free certificate only covers names directly under the zone. For a domain under it, such as `dev.example.com`, add names like these to `terraform.tfvars` (see "Serving the API" in [deploy/README.md](deploy/README.md)):

```hcl
hostnames = { backend = "bg-api-dev.example.com", static = "static-dev.example.com", index = "idx-dev.example.com" }
```

### 3. Choose what to run

`live` and `staging` hosts read OA.Works' own 1Password items by default, from `deploy/ansible/group_vars/live/api.yml` and `group_vars/staging/api.yml`. To read yours, set all three in `deploy/ansible/group_vars/live/overrides.yml`, which git ignores, with your SSH key's file:

```yaml
api_onepassword_account: …               # the account's ID, or its sign-in address
api_onepassword_vault: Example Secrets   # the vault from step 1
api_onepassword_item: Example API        # the item from step 1, by title or ID
ansible_ssh_private_key_file: ~/.ssh/id_rsa   # otherwise ~/.ssh/oaworks-deploy-production
```

For a `staging` host, also set `api_inbox_domain` in `group_vars/staging/overrides.yml` to a domain whose mailboxes should get staging's logs and alerts, or they go to OA.Works'.

The scheduled jobs in `server/src/schedule.coffee`, such as reloading journals and fetching sources' changes, run by default. Set `api_schedules` to change that. See "Schedules" in [deploy/README.md](deploy/README.md).

To deploy from a fork, set `api_repo` and `api_ref` too. See "Which repository hosts clone" in [deploy/README.md](deploy/README.md).

### 4. Configure the Droplet and start the API

```bash
export OP_SERVICE_ACCOUNT_TOKEN=…
cd deploy/ansible
ansible-playbook -i inventory.live.yml site.yml
ansible-playbook -i inventory.live.yml verify.yml
```

It asks you to type `example.com`, since this deploys to live. nginx then serves the API. Once it answers, Ansible deploys the same release to the Worker:

```bash
curl https://bg.api.example.com/status
curl https://api.example.com/status
```

### 5. Deploy new versions

Push to `api_ref`, then run `site.yml` again. It builds the new commit beside the running one, then switches to it with no downtime, and deploys its Worker. A run with nothing new changes nothing.

### Not automated yet

- **Loading data,** because `fixtures.yml` only loads into local VMs so far.

To deploy from another machine, see "Running from another machine" in [deploy/README.md](deploy/README.md).

### Removing it

See the end of "A Droplet" in [deploy/README.md](deploy/README.md). OpenTofu refuses to delete the OpenSearch cluster, so that its data isn't lost by accident.
