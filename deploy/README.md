# Deploying the API

OpenTofu (`tofu/`) creates the cloud resources:
- On DigitalOcean: a Droplet with a cloud firewall and DigitalOcean's metrics agent, and a managed OpenSearch cluster.
- On Cloudflare: DNS records and a certificate, unless `cloudflare_zone_id` is null.

Ansible (`ansible/`) configures the software on a host, which is either that Droplet or a local VM. It also runs tasks against a host: loading fixtures and running the API's tests.

There are two environments, `live` and `staging`, each with its own folder in `tofu/`, inventory and settings. Checks stop a run that would mix them up (see "Deploying to the right environment").

With a Cloudflare account, OpenTofu also routes `api.<domain>` to a Worker that you create by hand, and Ansible deploys to it with each release (see "The Worker").

## Tools

- [OpenTofu](https://opentofu.org/docs/intro/install/) 1.13, from 1.13.1, for Droplets.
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

Each environment is a folder in `tofu/`, whose `main.tf` fixes what must never be mixed up: the instance's name, its domain and its Worker. `state.tf` fixes where its state is kept, and `variables.tf` has the other settings, such as sizes. Their defaults are OA.Works' own. Both folders call the same module, `tofu/modules/instance`. These steps use `live`; for staging, use `staging` in its place.

To deploy OA.Works' own live or staging, you need:
- **The environment's tokens and its state's passphrase,** as the environment variables below.
- **Your own SSH key for it,** at `~/.ssh/oaworks-deploy-production` or `~/.ssh/oaworks-deploy-staging`, with its `.pub` file beside it (see "Engineers' SSH keys"). To use another file, set `ssh_public_key_files` in `terraform.tfvars`, and `ansible_ssh_private_key_file` in `deploy/ansible/group_vars/<environment>/overrides.yml`.
- **For live only, `droplet_vpc_inbound_ports`,** in `tofu/live/terraform.tfvars`, which git ignores. It has no default, so OpenTofu asks for it if it's missing. Use the value live has now: answering `[]` closes any ports that are open.

```hcl
# tofu/live/terraform.tfvars
droplet_vpc_inbound_ports = […]   # TCP ports open to the rest of the Droplet's VPC: [] for none
```

For an environment that's already running, skip to "Then create the resources". To run your own instance, read "Your own instance" first.

Once, by hand:
1. Create a private DigitalOcean Spaces bucket, with the name that `state_bucket` has in `state.tf`. Give each environment its own. Turn on versioning, so that earlier states can be recovered, which [only the API can do](https://docs.digitalocean.com/products/spaces/how-to/enable-versioning/), with a full-access Spaces key:

   ```bash
   aws s3api put-bucket-versioning --bucket <bucket> --endpoint-url https://<region>.digitaloceanspaces.com --versioning-configuration Status=Enabled
   ```

2. Create a Spaces access key that can read and write that bucket only.
3. Add your SSH key for the environment to the DigitalOcean account (see "Engineers' SSH keys").
4. In Cloudflare, create the Worker and its key-value store, then the API tokens (see "The Worker").

Then create the resources:

```bash
cd deploy/tofu/live
export DIGITALOCEAN_TOKEN=…
export CLOUDFLARE_API_TOKEN=…                        # see "The Worker"
export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…   # the Spaces access key
export TF_VAR_state_passphrase=…                     # at least 16 characters
tofu init
tofu apply
```

OpenTofu encrypts the state with the passphrase, because it holds the OpenSearch password and a certificate's key. Without the passphrase, nobody can read or change the instance with OpenTofu, so keep it in 1Password.

`tofu apply` writes `deploy/ansible/inventory.live.yml` (ignored by git), which holds the Droplet's address, the OpenSearch cluster's address and login, `api_env`, `api_domain`, `api_hostnames`, the Origin certificate and its key, and Cloudflare's addresses. cloud-init has already created `oaw` with the keys in `ssh_public_key_files`.

`live` and `staging` read OA.Works' own 1Password items by default (see "The API's settings and secrets"). To read another, set all three in `deploy/ansible/group_vars/live/overrides.yml`, which git ignores:

```yaml
api_onepassword_account: …   # the account's ID, or its sign-in address
api_onepassword_vault: Example Live Secrets
api_onepassword_item: Example API   # by title or ID
```

Then configure the Droplet:

```bash
cd deploy/ansible
ansible-playbook -i inventory.live.yml site.yml
ansible-playbook -i inventory.live.yml verify.yml
```

On a Droplet, the API reaches OpenSearch at `http://127.0.0.1:9200`, as production's does, and `site.yml` writes that into `worker/secrets/settings.json` as `index.url`, before building. nginx passes those requests on to the managed cluster (see "Serving the API"). The cloud firewall replaces ufw. Every host also has `doctl`, DigitalOcean's CLI.

`tofu apply` can be run again. With the same settings it changes nothing.
- Changing `opensearch_size`, `opensearch_node_count`, `opensearch_storage_gib`, `opensearch_version` or `region` changes the cluster in place.
- OpenTofu refuses any plan that would delete the cluster, such as one that renames the instance with `name`.
- Changing `image` or `region` replaces the Droplet, and its disk with it. `site.yml` puts back the checkout and settings, but not fixtures or results.
- A Droplet created before OpenTofu set `monitoring` keeps running without DigitalOcean's metrics agent, since adding it would replace the Droplet. Install it once on the Droplet, from DigitalOcean's [package repository](https://docs.digitalocean.com/products/monitoring/how-to/install-metrics-agent-repository/).

To remove everything, tell OpenTofu to forget the cluster, since it refuses to delete it, then destroy the rest:

```bash
cd deploy/tofu/live
tofu state rm module.instance.digitalocean_database_cluster.opensearch
tofu destroy
```

Then delete the cluster, `<name>-opensearch`, in DigitalOcean's control panel, which deletes its data, and the Worker and its key-value store in Cloudflare's dashboard.

### Your own instance

The defaults are OA.Works' own, so change these first. Commit the ones in `main.tf` and `state.tf`:
- **`main.tf`:** `name` and `domain`, and `worker_name` if your Worker has another name.
- **`state.tf`:** `key`, and the defaults of `state_bucket` and, if the bucket isn't in `nyc3`, `state_region`.
- **`variables.tf`:** the defaults of the settings below. Or leave the file alone, and set them in `terraform.tfvars`, which wins, and can set `state_bucket` and `state_region` too.

```hcl
# tofu/live/terraform.tfvars
ssh_public_key_files      = ["~/.ssh/id_rsa.pub"]  # the keys must be in the DigitalOcean account too
cloudflare_zone_id        = "…"             # the zone that holds the hostnames, or null for nothing in Cloudflare
cloudflare_account_id     = "…"             # the account that runs the Worker at api.<domain>, or null for no Worker
droplet_vpc_inbound_ports = []
opensearch_size           = "db-s-4vcpu-8gb"
opensearch_storage_gib    = null            # within the range DigitalOcean allows for opensearch_size: null lets it choose
# opensearch_version         = "2.19"       # DigitalOcean offers 2.19, 3.3 and 3.6
# opensearch_node_count      = 1
# opensearch_trusted_sources = ["203.0.113.7"]  # also allowed to reach the cluster directly, not through idx
# region                     = "nyc3"
# droplet_size               = "s-8vcpu-16gb-480gb-intel"  # a slug from `doctl compute size list`
# hostnames                  = { backend = "bg-api.example.com" }  # live only: see "Serving the API"
```

Then set your 1Password item, and `ansible_ssh_private_key_file`, in `deploy/ansible/group_vars/live/overrides.yml`. Both are described above.

### A staging instance

Staging runs alongside live, at `oaworks.dev`, and behaves like it, with the differences under "The API's settings and secrets". Follow the steps above with `staging` in place of `live`. It needs no `terraform.tfvars`:

```bash
cd deploy/tofu/staging && tofu init && tofu apply
cd ../../ansible && ansible-playbook -i inventory.staging.yml site.yml
```

Its Worker is `paradigm-staging`, and its pm2 processes are `paradigm_staging`, `paradigm_staging_async` and so on.

Give each environment its own credentials, so that staging's can't change live:
- **The state:** a Spaces bucket for each, an access key for each that only reaches its own bucket, and a different passphrase. The wrong passphrase can't read the state.
- **1Password:** a vault for each, and a service account for each that can only read that vault.
- **Cloudflare:** tokens for each, limited to its own Worker and zone (see "The Worker").

### Starting staging with a copy of live's data

OpenTofu can adopt an OpenSearch cluster that you made from live's backup. Before staging's first `tofu apply`:

1. In DigitalOcean's control panel, [fork live's cluster](https://docs.digitalocean.com/products/databases/opensearch/how-to/fork-clusters/) as `api-staging-opensearch`. OpenTofu can't rename a cluster, so with any other name its plan fails.
2. Reset the password of the fork's `doadmin`, the login to OpenSearch itself, because the fork copies live's. The API's users are data in the index, so this doesn't affect them.
3. Check that the fork has the `region`, `opensearch_version`, `opensearch_size`, `opensearch_node_count` and `opensearch_storage_gib` that `tofu/staging/variables.tf` has as defaults. Change any that differ there, and commit them, or `tofu apply` changes the fork to match.
4. Adopt it, with the ID from `doctl databases list`, and check the plan:

   ```bash
   cd deploy/tofu/staging
   tofu init
   tofu import module.instance.digitalocean_database_cluster.opensearch <cluster ID>
   tofu plan
   ```

   The plan must not create, change or destroy the cluster.

Staging's 1Password item needs live's `encrypt` salt and IV to read the copy. The copy has live's users with their API keys, and organisations' keys, so protect staging as you would live. For users' keys to work on staging, see "Users' API keys".

### Deploying to the right environment

Before it changes anything, `site.yml` checks that:
- The run is for one environment.
- A Droplet's `api_env` matches its group in the inventory, `live` or `staging`.
- `group_vars/all/overrides.yml` doesn't exist, when deploying to a Droplet, because both environments would read it. A local host may use it.
- The host's `/etc/oaworks/environment` names the same environment. cloud-init writes it on new Droplets. A local host needn't have it, but can't have a Droplet's.
- The 1Password item has the environment's name in a field called `environment`, outside any section.

To run only these checks, use `--tags always`:

```bash
ansible-playbook -i inventory.staging.yml site.yml --tags always
```

A run on live then asks you to type its domain. To answer without a terminal, pass `-e confirm_domain=oa.works`. Check mode doesn't ask.

### Moving an existing live instance to this layout

Do this once for an instance whose settings are in `deploy/tofu/terraform.tfvars`.

1. Move its files, rather than copying them:

   ```bash
   cd deploy
   mv tofu/terraform.tfvars tofu/live/
   mkdir -p ansible/group_vars/live
   mv ansible/group_vars/all/overrides.yml ansible/group_vars/live/
   rm -r tofu/.terraform ansible/inventory.yml
   ```

2. Delete `name`, `domain` and `worker_name` from `tofu/live/terraform.tfvars`. Check that they're what `tofu/live/main.tf` has, and that `key` in `tofu/live/state.tf` is the old `<name>/terraform.tfstate`. Then delete each setting whose value is already its default in `tofu/live/variables.tf` or `state.tf`, and keep the rest. For OA.Works' live, that leaves only `droplet_vpc_inbound_ports`. For any other instance, also add the settings that the file left to the old defaults, because the defaults are now OA.Works' live's (see "Your own instance").
3. With the tokens you've been using, since this plan still reads the key-value store, run:

   ```bash
   cd tofu/live
   tofu init
   tofu plan
   ```

   The plan must only:
   - move resources, each shown as "has moved to `module.instance.…`"
   - forget `cloudflare_workers_script.api` and `cloudflare_workers_kv_namespace.api`, each shown as "will be removed from the OpenTofu state but will not be destroyed"
   - create `module.instance.local_sensitive_file.inventory`, the new inventory file.

   If it would change or destroy anything, or create anything else, stop. Otherwise run `tofu apply`.
4. Save the private key that the Droplet accepts as `~/.ssh/oaworks-deploy-production`, unless `ansible/group_vars/live/overrides.yml` sets `ansible_ssh_private_key_file`, which wins. Then use it to mark the Droplet as live's:

   ```bash
   ssh -i ~/.ssh/oaworks-deploy-production oaw@<host> 'sudo mkdir -p /etc/oaworks && echo live | sudo tee /etc/oaworks/environment'
   ```

5. Add a text field called `environment`, with the value `live`, to the instance's 1Password item, outside any section.
6. Check it all, changing nothing:

   ```bash
   cd ../../ansible
   ansible-playbook -i inventory.live.yml site.yml --check --diff
   ```

7. Replace the Cloudflare tokens with narrower ones (see "The Worker").

**After that, never run `tofu apply` for live from a commit with the old layout,** where `main.tf` is directly in `deploy/tofu`. It would destroy and recreate everything, OpenSearch and its data included, because `prevent_destroy` goes with the configuration. It would also upload a placeholder over the Worker. With `terraform.tfvars` moved away, the old layout stops to ask for its variables: don't answer.

## Engineers' SSH keys

Each engineer has their own key for each environment. To make one for staging:

```bash
ssh-keygen -t rsa -b 4096 -f ~/.ssh/oaworks-deploy-staging
```

Add `~/.ssh/oaworks-deploy-staging.pub` to the DigitalOcean account, under any name: OpenTofu finds it by the key itself, and stops if it isn't there.

OpenTofu only gives keys to a Droplet when it creates it. After that, someone who already has access adds yours:

```bash
ssh -i ~/.ssh/oaworks-deploy-staging oaw@<host> 'cat >> ~/.ssh/authorized_keys' < colleague.pub
```

To take away someone's access, delete their line from that file, and their key from the DigitalOcean account.

## Running from another machine

OpenTofu's state is in Spaces, and Ansible keeps none, so any machine can deploy. It needs:
- **A checkout of this repository,** with OpenTofu and Ansible installed (see "Tools").
- **The tokens:** DigitalOcean's, Cloudflare's, the Spaces key, the state's passphrase and 1Password's.
- **Your own SSH key for the environment,** which the host must already accept (see "Engineers' SSH keys").
- **For live only, `deploy/tofu/live/terraform.tfvars`,** with its `droplet_vpc_inbound_ports`.
- **`deploy/ansible/group_vars/<environment>/overrides.yml`,** if the environment has one. Without it, a run puts back the defaults of everything it sets.

Git ignores `terraform.tfvars` and `overrides.yml`, so keep them in 1Password too.

In the environment's folder, `tofu init`, then `tofu apply`, write its inventory there, changing nothing else. Then run `site.yml` as usual.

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

The role leaves alone an OpenSearch installed some other way, running or not. That means an `opensearch.service` that runs a different program, or something already answering on port 9200. On later runs it keeps the install's cluster name and data directory.

Local hosts don't get `worker/secrets/settings.json` written, so connecting the API to an index stays your choice. Either write the settings yourself and rebuild, or set `api_write_settings: true` to write `index_url` (`http://127.0.0.1:9200`).

The API runs under pm2 as `oaw`, as on a Droplet, and pm2 restarts it whenever its bundle is rebuilt (`api_watch`). After changing the code, run `npm run build` in `api_dir`. Use `sudo -u oaw pm2 status` and `sudo -u oaw pm2 logs` to see it.

`base` hardens SSH, so the first run on a new VM may need `ansible_user: root`. It gives `oaw` root's keys and then removes root's, so connect as `oaw` afterwards.

## Which repository hosts clone

Hosts clone `https://github.com/oaworks/api.git` at `main` unless told otherwise. Every run of `site.yml` moves the checkout to the tip of `api_ref`, and rebuilds the API if that changed anything. To put a branch on staging, push it to `api_repo`, then run:

```bash
ansible-playbook -i inventory.staging.yml site.yml -e api_ref=my-branch
```

The next run without `-e api_ref` goes back to `main`. To keep a branch there for longer, or to deploy from another repository, such as a fork, put the settings in `deploy/ansible/group_vars/live/overrides.yml` or `group_vars/staging/overrides.yml`, which git ignores, or on a local host in its inventory:

```yaml
api_repo: https://github.com/<you>/api.git
api_ref: my-branch
```

The repository must be public, and its URL HTTPS. A run also moves an existing checkout to a changed `api_repo`. Git refuses to move a checkout with local changes, and the run fails rather than lose them. Local hosts leave an existing checkout where it is, so a run doesn't switch a developer's branch. Run with `-e api_update=true` to move one.

## Running the API, and deploying a new version

Every host runs the API under pm2 as `oaw`, with production's process names and memory caps, and `pm2 startup` brings the processes back after a reboot. With `api_env` `dev`, `live` or `staging`, there are seven: the main process, and six background ones that each listen on the port of the `server.json` setting they serve. Local hosts have `api_env: local`, and only the main process runs. Each process loads `~/json-logs.cjs` before the API, so that every line in pm2's log files is JSON: see [Reading logs](../docs/logging.md#reading-logs). logrotate rotates those files daily, keeping `api_logs_kept` days, and has pm2 reopen them, so no line is lost.

On a Droplet (`api_releases`), each run of `site.yml`:
1. Fetches `api_repo` into `~oaw/repo.git` and finds the commit at `api_ref`.
2. Builds that commit with its settings in a folder of its own, `~oaw/releases/<commit>-<settings>`, unless that's already built. The running API is untouched while it builds. A build that fails changes nothing that runs, and the next run builds it again.
3. Points `api_dir` at the release and reloads pm2. The main process runs in pm2's cluster mode, so a reload starts the new process before stopping the old one, which finishes its requests first: there's no downtime. The background processes restart one at a time.
4. Checks that `/status` reports the new build. If it doesn't, the run points `api_dir` back at the previous release, reloads, and fails. A release that builds but then fails to start still causes a brief outage, because pm2 stops the old process anyway. The run switches back at the first refused connection, which took about two seconds in tests.
5. Removes old releases, keeping the running one, the one before it and `api_releases_kept` more.

A run with the same commit and settings changes nothing. Changed settings, including a secret changed in 1Password, make a new release, because the build embeds them. To roll back, run with `-e api_ref=<an earlier commit>`: if its release is still there, switching to it needs no build.

Data that must outlive a release, such as imports and Europe PMC's full texts, goes in `api_data_dir` (`~oaw/data`). On a Droplet set up before releases, where `api_dir` is a folder, the run fails until it's moved aside.

On a local VM, the API runs from `api_dir` itself, and pm2 restarts it whenever it's rebuilt.

### Checking what a run would change

Check mode reports what each task would change, and changes nothing on the host. `--diff` also shows the changes in files, except those that hold secrets:

```bash
ansible-playbook -i inventory.staging.yml site.yml --check --diff
```

It still reads 1Password, git's and pm2's state on the host, and whether the Worker exists in Cloudflare. On a Droplet:
- **A new commit at `api_ref`, or changed settings:** check mode can't build the release, so it reports it as one change, "Would build `<release>` from commit `<commit>`, switch to it, deploy its Worker, and remove old releases", and stops checking the api role. It doesn't show what the release would change in pm2 or Cloudflare, or check its scheduled jobs.
- **A release that's already built,** as when rolling back: it shows the switch and "Would deploy `<release>`'s Worker", but not pm2's reload.

Ansible only writes a release's settings when it builds it, so a real run never notices a setting changed by hand on the host. Check mode compares the running release's settings files with what Ansible would write, and lists any that differ, by name only, such as `worker/secrets/google.json: apikey has a value on the host, and would be emptied`. A new release replaces those files, so to keep a value, put it in 1Password. It can't see secrets set directly in Cloudflare, because Cloudflare doesn't reveal them.

A host that `site.yml` hasn't configured yet may fail in check mode, which can't install what later tasks need. CI checks check mode on Droplet-style releases, not on local VMs' checkouts.

## Serving the API

On a Droplet, nginx serves the API as production does, with production's timeouts, upload limit and rate limits. Its names come from `api_hostnames`, which OpenTofu sets from `domain` and `hostnames`:
- **`backend`** (`bg.api.<domain>`) proxies to the API, and serves `/client` and `/docs` from it. It goes through Cloudflare.
- **`static`** (`static.<domain>`) serves `~oaw/static`. It goes through Cloudflare.
- **`index`** (`idx.<domain>`) serves OpenSearch, to anyone with a login from the 1Password item's `nginx.htpasswd` section (`nginx_index_logins`), as production's `idx.oa.works` does. Each field there is a login, and its label is the username. A password field's value is hashed for you into `/etc/nginx/htpasswd`, salted by `idx.<domain>` and the username, so the file only changes when a login does. A text field's value is an htpasswd hash, such as from `openssl passwd -6`, which goes in as it is. It goes through Cloudflare, so a request can take at most 100 seconds and send at most 100 MB.

`api` (`api.<domain>`) is the Cloudflare Worker's (see "The Worker"). With `cloudflare_account_id` set, OpenTofu creates a route from `api.<domain>/*` to it, and a DNS record that points `api.<domain>` at the Droplet. The Worker hands the requests it can't serve on to that record, and nginx serves them as it does `backend`. OpenTofu also makes the Worker a login for `index`.

nginx also listens on `127.0.0.1:9200`, where production's API finds its OpenSearch, and passes requests on to the managed cluster. It checks the cluster's certificate, which is from Let's Encrypt, against the system's CAs, and adds the cluster's login, which only root can read on the Droplet. Like a direct connection, it doesn't limit the size of requests, and lets them run for an hour. The cluster itself only accepts the Droplet, and any addresses in `opensearch_trusted_sources`: everyone else goes through `idx.<domain>`.

nginx comes from nginx.org's apt repository, at the release `nginx_version` names, not from Ubuntu's, so it differs from production's. DigitalOcean moves the cluster to new addresses, and Ubuntu 22.04's nginx 1.18, which production runs, only looks the address up when it starts or reloads: on `oix` on 12 November 2026, the API and `idx.<domain>` lost OpenSearch until nginx was reloaded. From 1.27.3, nginx looks it up again whenever the DNS record expires, every 30 seconds for DigitalOcean's. nginx.org's nginx runs as the `nginx` user and reads its sites from `/etc/nginx/conf.d`, where the API's is `api.conf`. On a host that ran Ubuntu's nginx, the next run replaces it, with its configuration files, and nginx doesn't serve the API until the nginx role finishes.

OpenTofu creates a Cloudflare Origin certificate for these names, which only Cloudflare trusts. Set the zone's SSL/TLS encryption mode to "Full (strict)".

`test` (`test.api.<domain>`) proxies to the API without Cloudflare in front, as production's `test.api.oa.works` does, so requests can run for an hour rather than Cloudflare's 100 seconds. OpenTofu points its DNS records straight at the Droplet. The Origin certificate doesn't cover it, so certbot gets it a certificate from Let's Encrypt, as production's has, and renews it with its own timer. Let's Encrypt checks the name over HTTP, so the first run needs the DNS records in place; nginx serves `test`'s HTTPS site, `/etc/nginx/conf.d/api.test.conf`, once the certificate exists. certbot registers with Let's Encrypt without an email address, which Let's Encrypt no longer uses for expiry warnings.

`test` allows each visitor 2 requests a second, with a burst of 100 refused at once rather than queued, as production does. Production counts visitors by `CF-Connecting-IP`, which a visitor to `test` can leave out or change, so it may not limit them at all; `test` here counts them by their address instead.

Requests through Cloudflare come from Cloudflare's addresses, with the visitor's in the `CF-Connecting-IP` header, and nginx logs the visitor's. The Droplet accepts requests from anyone, who could set that header too, so nginx only believes it from the addresses Cloudflare publishes, which OpenTofu reads into `api_cloudflare_ip_ranges`. If Cloudflare adds addresses, run `tofu apply` and the nginx role again: until then, requests from the new addresses are logged as Cloudflare's.

nginx logs each request to `/var/log/nginx/access.json.log` as a line of JSON, with [OpenTelemetry's names](https://opentelemetry.io/docs/specs/semconv/http/http-spans/) for its fields, such as `client.address` and `http.response.status_code`, so that logging tools can read it without parsing rules. Requests to OpenSearch at `127.0.0.1:9200` go to `opensearch.json.log` instead. Each line also has:
- `cloudflare.ray_id`, the ID Cloudflare gives the request, for finding it in Cloudflare's logs.
- `nginx.request_id`, which nginx also sends to the API in the `X-Request-ID` header, and gives back in the response's `X-Request-ID`, so that people can quote it. If the API sets its own `X-Request-ID`, the response has the API's instead.
- `nginx.upstream.response_time`, how long the API took in seconds, or `null` when nginx served the request itself.
- `trace_id` and `span_id`, nginx's span for the request, with the Collector installed (see "Logs, traces and metrics in SigNoz"). They're empty when nginx didn't record it.

The API reads credentials and email addresses from the query string, so `url.query` has the values of the parameters in `api_query_secrets`, `apikey`, `auth`, `email`, `notify`, `orgkey`, `password` and `token`, replaced with `REDACTED`, as OpenTelemetry recommends, and is `REDACTED` as a whole if one of them is given more than once. To read the log: `sudo tail -f /var/log/nginx/access.json.log | jq`.

Cloudflare's free certificate only covers names directly under its zone. With a domain such as `dev.example.net` in the zone `example.net`, put the names directly under the zone, in `tofu/live/terraform.tfvars`:

```hcl
hostnames = { backend = "bg-api-dev.example.net", static = "static-dev.example.net", index = "idx-dev.example.net" }
```

## Logs, traces and metrics in SigNoz

On a Droplet, an OpenTelemetry Collector on the host sends to [SigNoz Cloud](https://signoz.io/). Set `otelcol_install: false` to send nothing.

It sends:
- **Logs:** pm2's log files, and nginx's JSON logs. Lines from `opensearch.json.log` have `oaworks.opensearch: true`.
- **Traces:** nginx traces each request and passes its trace on to the API, whose processes trace the requests they serve and make, with `fetch` or `node-fetch`. Log lines written during a traced request carry its `trace_id` and `span_id`, so SigNoz links them to the trace.
- **Metrics:** the host's CPU, memory, disks, filesystems, network, load and processes; nginx's connections; and each API process's event loop, heap and garbage collection.

Put the account's ingestion key, from SigNoz's Settings, Ingestion, in the 1Password item as the field `ingestion_key` in a section `signoz` (`otelcol_signoz_key`). Without it, the run stops before it installs the Collector.

The Collector listens only on `127.0.0.1`. It keeps what it hasn't sent on disk, in `/var/lib/otelcol-contrib`, and keeps trying until SigNoz takes it, so a restart or short outage loses nothing. An outage that fills that queue (`otelcol_queue_batches`) stops it reading the logs, which it picks up where it stopped once SigNoz is back, unless logrotate has compressed them by then; traces and metrics sent to it meanwhile are lost. systemd stops it using more than `otelcol_memory_max_mib`, and it refuses data before then: the host has run out of memory before. To see what it's doing: `sudo journalctl -u otelcol-contrib`, and `curl 127.0.0.1:13133` for its health.

Most of the API's spans are its requests to OpenSearch, through nginx at `127.0.0.1:9200`. The Collector tags them, and nginx's spans for them, with `oaworks.opensearch: true`, to filter out in SigNoz, or drops them, and their log lines, with `otelcol_drop_opensearch: true`. It redacts the values of the parameters in `api_query_secrets`, and in `otelcol_outbound_secrets`, which carry the API's credentials for third parties, in spans' URLs.

nginx records every request (`nginx_otel_sample_percent`), and a request that arrives in a trace, such as from the Worker, follows that trace's choice. The API's processes record whatever nginx does, and every request they start themselves. Requests the API makes, to third parties too, carry its trace in a `traceparent` header. Tracing adds a few megabytes to each API process, which is small beside their heaps.

## The Worker

You create each environment's Worker and its key-value store by hand, and neither OpenTofu nor Ansible creates or deletes them. Uploading a Worker replaces any other of that name, and creating one needs a token that can edit every Worker in the account, live's included.

Live's Worker is `paradigm`, and staging's is `paradigm-staging` (`worker_name` in the environment's `main.tf`). Once, before the environment's first `tofu apply`, in Cloudflare's dashboard:
1. Check that the account has no Worker of that name. If it does, stop, and find out what it's for.
2. Create a key-value (KV) namespace.
3. Create a Worker with that name. Any code will do, since the first deploy replaces it.
4. Bind the namespace to the Worker as `Paradigm`, the name that live's and staging's settings expect.

Then create two account-owned API tokens for the environment. Cloudflare can [limit a token to specific Workers](https://developers.cloudflare.com/workers/authorization/workers/), once they exist:
- **For Ansible,** in the 1Password item's `construct` section, as `api_token`: Editor on that Worker only.
- **For OpenTofu,** as `CLOUDFLARE_API_TOKEN`: Editor on that Worker, and edit access to DNS, SSL and Certificates, and Workers Routes on the environment's zone only.

Neither needs any permission for KV, so staging's tokens can't read live's store.

### Deploying it

When the inventory names a Worker, each run deploys the running release's Worker once the release answers. It uses production's own mechanism: it writes `secrets/construct.json` into the release, runs `construct.coffee deploy worker secrets` there, and removes the file. That uploads the release's `worker/dist/worker.min.js`, and each `worker/secrets/*.json` as a secret, with the system token that the release's server was built with. The Cloudflare API token comes from the field `api_token` in the 1Password item's `construct` section (`api_worker_token`). It's read with the settings, so that if it's missing, the run stops before building. The run also stops before building if Cloudflare doesn't have the Worker, with a store bound as `Paradigm`, because uploading would create it.

`construct.coffee` reports Cloudflare's refusals but exits successfully, so the run checks what it printed. Then it checks that Cloudflare lists the key-value store and every secret among the Worker's bindings. If either check fails, so does the run, and the next run tries again. `~oaw/.worker-release` records the release the Worker runs: a run with nothing new doesn't deploy it, and switching back to an earlier release deploys that release's Worker.

The Worker's `settings.json` reaches OpenSearch at `idx.<domain>`, with the login OpenTofu made for it. The server's `server.json` keeps `http://127.0.0.1:9200`, as in production.

### Users' API keys

The Worker looks a user's API key up only in its key-value store, at `auth/apikey/<key>`. Only the backend searches the `users` index for it. Production's store has gathered those entries over the years, as users were created and logged in, but a new instance's starts empty. So once users have been copied into a new instance's index, its Worker refuses every API key, with a 401, until the keys are copied into the store too. The users' records don't need copying: the Worker reads each from the index, and stores it, the first time its key is used.

`scripts/seed-kv-apikeys.sh` copies the keys. Once `site.yml` has deployed the release's Worker, run it on the host, as `oaw`:

```bash
ssh oaw@<host> bash -s < deploy/scripts/seed-kv-apikeys.sh
```

It reads the index, the store's address (`server.json`'s `kv`) and the system token from the running release, and writes through the Worker's `/kv` route, as the server does. It refuses to run if `kv` is at `oa.works`, which is production's store. It writes only keys that are missing or wrong, so it can be run again at any time. It skips keys that two users share, which production's backend refuses too, and it stops if there are more than 10,000 users, which one search can't return.

The Worker answers before it has stored a key, so a write it reports can still fail. Run the script again a few minutes later: it should write nothing.

On Cloudflare's free Workers plan, the store takes 1,000 writes a day, counted until midnight UTC, and logins need some of them. Pass `--max-writes 800` (`bash -s -- --max-writes 800`), and run it on following days until it writes nothing.

Once a user's entries are in the store, nothing changes them, so a user changed or deleted in the index later keeps whatever the store has.

## Schedules

The server runs the scheduled jobs in the commit's `server/src/schedule.coffee`: reloading journals and permissions, fetching sources' changes, and running the report queues. The file's `_dev` and `_live` flags say which jobs run on dev and which on live. The server counts as live with `api_env: live` or `staging`, and as dev otherwise.

With `api_schedules` on, the server runs them. It's on by default for `api_env: live` and `staging` with releases, because a live instance should behave like live, and off otherwise. Set `api_schedules: false` to turn them off on a live instance, or `true` to run them on a dev one. Off, `site.yml` writes `cron: false` into the server's settings, which stops it running any. They need releases, so they only run on Droplets.

The server's `schedule_offset_hours` setting, a whole number of hours from -14 to 12, runs every job that has a cron expression that many hours later, so that an instance running beside production doesn't repeat its jobs at the same moment. Staging has 3, so a job at `0 21 * * *` runs at 00:00 UTC. The server reads each expression in the timezone that many hours behind UTC, so days and weeks shift with the hours. Jobs that run at startup or in a loop aren't affected. `/status` lists the `timezone` and `offset_hours` of each job it shifted. Any other value is logged as an error, and the jobs run unshifted. Set it for another instance with `api_files_overrides`:

```yaml
api_files_overrides:
  server/secrets/server.json:
    schedule_offset_hours: 6
```

A scheduled job that the code doesn't define stops the server starting, even with `cron: false`. So before building, each run checks that the commit defines every job in its schedule, and names any that it doesn't.

## Destructive playbooks

Playbooks that could change or delete an API's data only run on a host that has the file `/etc/oaworks/allow-destructive-playbooks`. `fixtures.yml` is the only one so far.

No host has the file to start with, so a playbook pointed at the wrong host, such as production, refuses to run there. No playbook writes or removes the file, and no setting turns the check off. It guards against mistakes: anyone who can use `sudo` on the host can still create the file.

To allow destructive playbooks on a host whose data you can lose, such as a local VM, create the file once. To stop them again, delete it:

```bash
ssh oaw@<host> sudo install -D -m 0644 /dev/null /etc/oaworks/allow-destructive-playbooks
ssh oaw@<host> sudo rm /etc/oaworks/allow-destructive-playbooks
```

A new destructive playbook imports the `protection` role before its other tasks, with `tags: [always]`, as `fixtures.yml` does.

## The API's settings and secrets

`api_env` says which API a host runs. On a Droplet, OpenTofu sets it to `live` or `staging`. Elsewhere it's `dev` unless you set it, or `local` for local hosts. `site.yml` writes the settings files that production runs that API with, `worker/secrets/*.json` and `server/secrets/server.json`. They're defined in `ansible/roles/api/defaults/main/api_files.yml`, copied from OA.Works' `api_config` repository: `api_files_shared` has what dev and live have in common, and `api_files_env` what each has of its own. `staging` has only what differs from live, whose files it takes first:
- `worker/secrets/mail.json` sends through Mailgun's `mg.` subdomain of `api_domain` (`mg.oaworks.dev`), as `OA.Works staging <donotreply@mg.oaworks.dev>`, so that staging never sends as production.
- `worker/secrets/settings.json`'s `auth.from` and `deposit.from` are `login@` and `deposits@` at `api_domain`, and `deposit.bcc` is empty, so deposit emails copy in only the logs mailbox, not `shared@oa.works`.
- `worker/secrets/settings.json`'s `log.logs`, `log.alert` and `log.notify` are tagged `+staging` (`routing+staging-backend-logs@`, and so on) at `api_inbox_domain`, so that staging's logs and alerts reach OA.Works' mailboxes, apart from live's. `mail.json`'s `to` isn't tagged, because the API puts it in the query strings it sends to Unpaywall and OpenAlex, where a `+` means a space.
- `worker/secrets/zenodo.json`'s `always_sandbox` is true, so every deposit goes to Zenodo's sandbox, with `sandbox`'s token, with or without `demo`. `token` is empty, so nothing can reach Zenodo itself: if `always_sandbox` were lost, a deposit would be saved for review with the error "No Zenodo credentials available".
- `server/secrets/server.json`'s `schedule_offset_hours` is 3 (see "Schedules").

Its `settings.json` keeps `name: Paradigm`, since the API builds its header names from it, including the `x-paradigm-system` that the Worker authenticates to the server with. Its processes report `staging` as their `deployment.environment.name`. `api_env` selects live's process list, port and schedules through `api_env_base`, which is `live` for `staging` and `api_env` otherwise. Each secret in them is a 1Password secret reference, `op://<vault>/<item>/[<section>/]<field>`, into one item for the environment:

```yaml
# group_vars/live/overrides.yml
api_onepassword_account: …   # the account's ID, or its sign-in address
api_onepassword_vault: Example Live Secrets
api_onepassword_item: Example API   # by title or ID
```

`group_vars/live/api.yml` and `group_vars/staging/api.yml` name OA.Works' own items, and `overrides.yml` in the same folder wins. `group_vars/staging/api.yml` also sets `api_inbox_domain` to `oa.works`; another instance's staging sets its own in `overrides.yml`. Hosts that aren't `live` or `staging` read the item that their inventory names, with the account that `OP_ACCOUNT` has, if it's set.

Sign in to 1Password on the machine that runs Ansible, with a service account (`export OP_SERVICE_ACCOUNT_TOKEN=…`, which `op` uses whatever the account is) or with `op signin`. Each run then:
1. Reads each reference that the files name with `op read`, on the machine running Ansible. Hosts need no access to 1Password.
2. Fails, listing them, if any reference has no value.
3. Writes the files into the API's checkout, readable only by `oaw`, with `api_settings` over the server's, so the server always uses this host's index. It rebuilds the API if they changed.

The item needs a field for each `op://` value in `api_files.yml`, and, for a Droplet, one called `environment`: see step 1 of [the README](../README.md). References follow 1Password's rules: names ignore case, and a vault or item named with characters other than letters, digits, `-`, `_`, `.` and spaces needs its ID instead. Each reference costs a service account two requests when the vault and item are given by ID, and three by name, so a live run reads about 40 to 60, against limits of 1,000 a day on 1Password's personal plans. As well as the secrets, the item holds the values that would give access or name someone if published here: the Google Sheet's ID and `root_email`.

The API's addresses come from `api_hostnames` (see "Serving the API"): its static files at `static`, live's backend at `backend` and its key-value store at `api`'s `/kv`. The mailboxes that get its logs, alerts and notices are at `api_inbox_domain`, which is `api_domain` unless set (OA.Works' staging sets `oa.works`, since `oaworks.dev` has no mailboxes); senders stay on `api_domain`. Live sends mail through Mailgun's `mg.openaccessbutton.org`, which the Mailgun key belongs to; staging sends through `mg.` at its own `api_domain`, which its own Mailgun key must be able to send from.

Change any value with `api_files_overrides`. **With `api_domain` left as `oa.works`, `live` points at production:**
- Through `server.json`'s `kv`, the server reads and writes production's key-value store at `https://api.oa.works/kv`.
- Each `npm run build` pings `settings.json`'s `bg`, production's backend, and fails if it doesn't answer.
- Both environments send log emails to OA.Works' addresses.

`staging` refuses `api_domain: oa.works`, and its `api_domain` defaults to `oaworks.dev`. Under another domain, the key-value store is at its own Worker's `/kv`. Without a Worker (`cloudflare_account_id = null`), turn it off:

```yaml
api_files_overrides:
  server/secrets/server.json:
    kv: false   # no key-value store
```

The files don't include `secrets/construct.json`, since every build would then deploy the Worker before the release had been checked. Ansible writes it only while it deploys the Worker (see "The Worker"). Local hosts write settings only with `api_write_settings: true`, and then only `api_settings`, because `group_vars/local.yml` sets `api_env: local`. Set `api_env` on the host in the inventory to write a local host's files too.

## Re-running and variables

`site.yml` can be run again at any time. A run that changes nothing reports `changed=0`. It builds the API whenever its last successful build was of another commit or other settings, so the next run retries a build that failed. Override variables on a host in the inventory, or with `-e`. A group's `vars:` in the inventory don't override `group_vars/droplet.yml` or `group_vars/local.yml`:

| Variable | Default | What it does |
| --- | --- | --- |
| `api_repo` | `https://github.com/oaworks/api.git` | Repository to clone. |
| `api_ref` | `main` | Branch, tag or commit to check out. `-e api_ref=<branch>` puts a branch on staging (see "Which repository hosts clone"). |
| `api_update` | `true` (`false` locally) | Move an existing checkout to `api_repo` and the tip of `api_ref`. |
| `api_clone` | `true` | `false` uses the checkout already in `api_dir`. |
| `api_dir` | `/home/oaw/api` | Where the API lives. Every playbook uses it, and `api_user` and `api_port`, from `group_vars/all/api.yml`. |
| `api_domain` | `oa.works` (`oaworks.dev` for `staging`) | The domain the API runs under, which its addresses in the settings files come from. |
| `api_inbox_domain` | `api_domain` (`oa.works` in `group_vars/staging/api.yml`) | The domain whose mailboxes get the API's own mail: its logs, alerts and notices. The settings' senders stay on `api_domain`. |
| `api_hostnames` | from `api_domain` | The API's names (see "Serving the API"). OpenTofu sets them on a Droplet. |
| `api_port` | `3000` for `live` and `staging`, `4000` otherwise | The API's port, as production has them. |
| `api_releases` | `false` (`true` on Droplets) | Build each version in its own folder beside the running one, and switch to it once it builds. |
| `api_releases_kept` | `1` | How many old releases to keep, besides the running one and the one before it. |
| `api_data_dir` | `/home/oaw/data` | Where the API keeps data that must outlive a release (`directory` in `server.json`). |
| `api_watch` | `false` (`true` locally) | Have pm2 restart the API whenever its bundle is rebuilt. |
| `api_start_timeout` | `30` | How long, in seconds, a new process may take to answer. pm2 keeps the old one running meanwhile. |
| `api_kill_timeout` | `60000` | How long, in milliseconds, pm2 gives a process to finish its requests before killing it. |
| `api_write_settings` | `true` (`false` locally) | Write the settings files: `api_settings`, by default only `index.url`, and the files for `api_env`. |
| `api_env` | `dev` (`local` locally) | `dev`, `live` or `staging`: write the settings files that production runs that API with, or for `staging`, live's with a few differences, reading secrets from 1Password. `local` writes only `api_settings`. OpenTofu sets it on a Droplet. |
| `api_env_base` | `live` for `staging`, else `api_env` | Which production API the host behaves like, for its processes, port and schedules. |
| `api_schedules` | on for `live` and `staging` with `api_releases`, else off | Run the scheduled jobs in the commit's `server/src/schedule.coffee` (see "Schedules"). Off, the server's settings get `cron: false`. |
| `api_worker_token` | `op://<vault>/<item>/construct/api_token` | The 1Password reference to a Cloudflare API token that can edit the Worker, for deploying it. |
| `api_worker_environment` | none | Environment variables for deploying the Worker, such as `NODE_EXTRA_CA_CERTS` behind a proxy. |
| `api_onepassword_account` | `$OP_ACCOUNT` (OA.Works' for `live` and `staging`) | The 1Password account that `op` signs in to, by ID or sign-in address. A service account's token overrides it. |
| `api_onepassword_vault` | `Backend Secrets` (OA.Works' for `live` and `staging`) | The 1Password vault that the secrets' references name: the settings files' and nginx's. |
| `api_onepassword_item` | OA.Works' for `live` and `staging`, else none | The item in that vault with the environment's secrets, by title or ID. dev, live, nginx and the Worker need it. |
| `api_log_level` | `debug` | The lowest level the API logs (`log_level` in `worker/secrets/settings.json`), for the Worker and the server. |
| `api_files_overrides` | none | Values to write over the settings files', by file. |
| `confirm_domain` | none | Live's domain, to deploy to live without being asked for it (see "Deploying to the right environment"). Only with `-e`. |
| `ansible_ssh_private_key_file` | `~/.ssh/oaworks-deploy-production` for `live`, `~/.ssh/oaworks-deploy-staging` for `staging` | The private key that Ansible connects with. |
| `api_expose_port` | `false` | Open `api_port` in ufw. |
| `node_version` | `24.22` | The Node.js minor release. Each run installs its newest patch release, and apt won't install another minor release, even with `apt upgrade`. |
| `opensearch_version` | `2.19.6` | Release installed on local hosts, matching the managed cluster's 2.19. A later change doesn't upgrade an existing install. |
| `opensearch_heap` | half the memory, 1g to 31g | JVM heap. |
| `opensearch_data_dir` | packaged default | Separate data directory for a new install. A run that would move an existing install's data directory fails instead. |
| `nginx_install` | `true` on Droplets | Serve the API with nginx. |
| `nginx_version` | `1.30.6` | The nginx.org release to install. Changing it installs that release on the next run, and restarts nginx. |
| `nginx_resolver` | `127.0.0.53` | The DNS server nginx looks the OpenSearch cluster up with: systemd-resolved's, on Ubuntu. |
| `nginx_index_logins` | `op://<vault>/<item>/nginx.htpasswd` | The 1Password section whose fields are the logins for `idx.<domain>`, by username: password fields are hashed for you, text fields are htpasswd hashes used as they are. |
| `nginx_opensearch_port` | `9200` | The local port where nginx passes requests on to the managed OpenSearch cluster. |
| `nginx_acme_server` | Let's Encrypt's | The ACME server certbot gets `test`'s certificate from. CI uses a stand-in. |
| `nginx_otel_sample_percent` | `100` | The percentage of requests that nginx starts a trace for, with the Collector installed. |
| `nginx_status_port` | `8080` | The port on `127.0.0.1` where nginx reports its connections to the Collector. |
| `otelcol_install` | `true` on Droplets | Send the host's logs, traces and metrics through the OpenTelemetry Collector (see "Logs, traces and metrics in SigNoz"). |
| `otelcol_signoz_region` | `us2` | The SigNoz Cloud account's region, as in the ingestion URL SigNoz shows under Settings, Ingestion: `ingest.<region>.signoz.cloud`. |
| `otelcol_signoz_key` | `op://<vault>/<item>/signoz/ingestion_key` | The 1Password reference to SigNoz's ingestion key. |
| `otelcol_drop_opensearch` | `false` | Drop the API's requests to OpenSearch from traces and logs, rather than tag them. |
| `otelcol_memory_max_mib` | `512` | The most memory, in MiB, that the Collector may use. |
| `otelcol_version` | `0.166.0` | The `otelcol-contrib` release to install. Changing it installs that release on the next run. |
| `api_query_secrets` | `apikey`, `auth`, `email`, `notify`, `orgkey`, `password`, `token` | The query string parameters whose values nginx's log and the traces redact. |
| `otelcol_outbound_secrets` | `access_token`, `api_key`, `key` | The query string parameters of the API's requests to third parties whose values the traces redact. |
| `api_logs_kept` | `14` | How many days of pm2's logs to keep. |
| `base_ssh_disable_root`, `base_ssh_disable_password`, `base_ufw`, `base_unattended_upgrades` | `true` | The prompts `configure_vm.sh` used to ask. |

## Fixtures

Fixtures are JSON Lines dumps of the API's indexes, about 2 GB in total, which give a development API realistic data. They contain encrypted emails and organisations' data, so keep them on machines you trust.

`fixtures.yml` can overwrite the API's data, so it only runs on a host that allows destructive playbooks (see "Destructive playbooks").

```bash
ansible-playbook -i inventory.local.yml fixtures.yml --tags get    # download into ~/api/fixtures
ansible-playbook -i inventory.local.yml fixtures.yml --tags load   # load them into the API's index
ansible-playbook -i inventory.local.yml fixtures.yml               # both
```

`get` reads `/fixtures/_meta.json` from `fixtures_url` (default `https://static.oa.works`, where production's dumps are, whatever `api_domain` is). It downloads that file and one `<index>.jsonl` per index it lists, overwriting what's there. It fails if the dump hasn't finished. If a source never seems to finish, adding `?clear` to its fixtures URL makes it start again.

`load` puts every file in `~/api/fixtures` into the index of the same name. It needs:
- A local host, whose pm2 restarts the API when it's rebuilt (`api_watch`).
- The API in development mode.
- The API configured with an index. **It loads into whatever index the API is configured with.**

It copies `files/fixtures_load.coffee` into `server/src` and rebuilds. Then it waits for the route, triggers the load and prints the count per index. It always removes the loader and rebuilds again, even if an earlier step fails. `-e fixtures_clear=true` empties each index before loading into it.

To generate fixtures from your own instance, add `static.folder` to its settings, rebuild, and call `/fixtures?trigger`.

## Tests

```bash
ansible-playbook -i inventory.local.yml api-tests.yml -e test_file=test.jsonl
```

This calls `http://127.0.0.1:<api_port>/test?sheet=<test_file>` on the host, so the API must be running there. The response is saved as `~oaw/results/<name>_<timestamp>.json`. Add `-e api_tests_fetch=true` to copy it into this repository's `results/` as well. Without `test_file`, the playbook lists the files it can use.

Test files live in `fixtures/` and are named `test*.jsonl`: one JSON object per line, as in `fixtures/test.jsonl`. The team keeps many more tests in a Google Sheet, so ask before writing new ones.

## Continuous integration

The "Deployment tests" workflow, `.github/workflows/infra.yml`, runs on pull requests that change `deploy/` or the workflow, whose longer steps are scripts in `.github/workflows/infra/`. It creates nothing outside its runner:
- It checks OpenTofu's formatting and validates each environment's configuration.
- It lints the playbooks and runs the filters' unit tests.
- It configures an `ubuntu-22.04` runner, the Ubuntu that Droplets run, as a `local` host with `site.yml`, OpenSearch included. The runner builds the pull request's own commit, served to the api role with `git daemon`, with made-up secrets from a stand-in for `op` (`ansible/tests/bin/op`), a stand-in for Cloudflare's API (`ansible/tests/fake_cloudflare.py`), and Let's Encrypt's test server, [Pebble](https://github.com/letsencrypt/pebble), in place of Let's Encrypt.

It then checks what could break a host, lose data or break production's Worker, rather than everything a run does:
- `site.yml` refuses to deploy to the wrong environment.
- A Worker that doesn't exist isn't created by deploying to it.
- `idx.<domain>` refuses requests without a valid login.
- nginx takes the visitor's address from `CF-Connecting-IP` only on requests from Cloudflare, for which the runner's `127.0.0.1` stands in, redacts credentials in the query strings it logs, and gives back the request ID it logs.
- A request through nginx reaches a stand-in for SigNoz Cloud, a second Collector that takes only the stand-in ingestion key, as nginx's span, the API's span beneath it and nginx's log line, all in one trace and redacted, along with the API's log lines and the host's and nginx's metrics. Requests to OpenSearch are tagged.
- `test.api.<domain>` serves the API with the certificate certbot got, limits a visitor who changes `CF-Connecting-IP` with each request, and serves a renewed certificate once certbot renews it.
- The server uses the host's own index, and runs no scheduled jobs.
- The Worker gets the release's settings and system token, once per release.
- Check mode changes nothing, on the host or in Cloudflare.
- A deploy keeps the release it replaced, on the next run too.
- A failed build leaves the running release serving, and deploys no Worker.
- `fixtures.yml` refuses to run on a host that doesn't allow it, even with `--tags`.

## Not covered yet

- Dev and live on one host, as production runs them. Each Droplet runs one `api_env`.
- Copying production's data into a new instance.
- macOS hosts. The old scripts could install on macOS; Ansible targets Linux VMs.
- Loading fixtures on a Droplet. `fixtures.yml` relies on pm2 restarting the API when it's rebuilt, which only local hosts do.
