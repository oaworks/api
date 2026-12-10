# Local VMs

"A local VM" in [deploy/README.md](../deploy/README.md) starts one with Lima. These are the things to know once it's running.

## Updating a VM made before nginx ran locally

Forward only nginx's port, then run `site.yml` again, which moves OpenSearch to `127.0.0.1:9201` and puts nginx in front of it on `9200`. Set up puma-dev as in "A local VM" first.

```bash
limactl stop oaworks
limactl edit oaworks --start \
  --set='.portForwards=[{"guestPort":6290},{"guestIP":"0.0.0.0","guestIPMustBeZero":false,"proto":"any","ignore":true}]'
cd deploy/ansible && ansible-playbook -i inventory.lima.yml site.yml
```

## How requests reach the VM

puma-dev answers for `*.test` on the Mac, with HTTPS certificates the Mac trusts, and passes every `*.oaworks.test` request on to `localhost:6290`, keeping its `Host`. Lima forwards that port, and only that one, to nginx in the VM, which serves the API's names under `api_domain` `oaworks.test` as a Droplet serves them under its domain:
- `api.oaworks.test` and `bg.api.oaworks.test`: the API. Locally there's no Worker, so both go straight to it.
- `test.api.oaworks.test`: the API, with an hour for each request.
- `idx.oaworks.test`: OpenSearch, behind the logins in `nginx_index_local_logins`.
- `static.oaworks.test`: `~oaw/static`.

nginx listens on `127.0.0.1:6290` over plain HTTP, and has no certificates of its own. In the VM, the API finds OpenSearch at `127.0.0.1:9200`, as on a Droplet, where nginx passes requests on to OpenSearch at `127.0.0.1:9201`.

If `*.oaworks.test` requests hang, puma-dev probably isn't running, and `.test` names then can't be looked up at all. It can't start while something else on the Mac holds port 80 or 443, such as another Lima VM whose ports Lima forwards, or Tailscale serving something (`tailscale serve status`). `sudo lsof -nP -iTCP:80 -iTCP:443 -sTCP:LISTEN` shows what holds them, and `~/Library/Logs/puma-dev.log` says `accept: invalid argument` when puma-dev couldn't get one. Free the ports, then run `puma-dev -uninstall && puma-dev -install`.

## Connecting the API to OpenSearch

OpenSearch's security plugin is off. The API doesn't use it until you choose to. Either write `worker/secrets/settings.json` yourself and rebuild, or have Ansible write `index_url` into it:

```bash
ansible-playbook -i inventory.lima.yml site.yml -e api_write_settings=true
```

## Changing the code

The VM doesn't share the Mac's files (`--mount-none`). The API's checkout is `/home/oaw/api` in the VM, and pm2 restarts the API whenever it's rebuilt. After changing it:

```bash
limactl shell oaworks sudo -u oaw sh -c 'cd /home/oaw/api && npm run build'
```

To run another branch or fork, set `api_repo` and `api_ref` (see "Which repository hosts clone") and run with `-e api_update=true`.

## Loading fixtures

Allow destructive playbooks on the VM once, then follow "Fixtures" in the deploy README. They load into whatever index the API uses, so connect it to OpenSearch first.

```bash
limactl shell oaworks sudo install -D -m 0644 /dev/null /etc/oaworks/allow-destructive-playbooks
```

## Traces, logs and metrics

The VM's Collector sends nginx's and the API's traces, their logs, and the VM's metrics to `host.lima.internal:4317`, which is the Mac's `localhost`, where otel-desktop-viewer listens. A request's spans from nginx and the API share its trace. While the viewer is closed, the VM keeps a little on disk and sends it once it's open. To send to SigNoz Cloud instead, set `otelcol_destination: signoz_cloud` with the settings that "Logs, traces and metrics in SigNoz" describes.

## Size

Lima gives the VM up to 4 CPUs and a 100 GiB disk that only takes the space it uses. The fixtures take about 2 GB, and the indexes about 5 GB. It needs 4 GB of memory, or 2 GB with `opensearch_install: false`.

## A VM that Lima doesn't run

Any Ubuntu VM with systemd will do. Copy `deploy/ansible/inventory.local.example.yml` to `inventory.local.yml`, edit it, and use it in place of `inventory.lima.yml`.
- `base` hardens SSH, so the first run on a new VM may need `ansible_user: root`. It gives `oaw` root's keys and then removes root's, so connect as `oaw` afterwards.
- nginx listens on the VM's `127.0.0.1:6290`. Forward that to your machine's, for example with `ssh -L 6290:127.0.0.1:6290`, or set `nginx_install: false` and use the API at the VM's `127.0.0.1:4000`.
- The OpenSearch role leaves alone an OpenSearch installed some other way: an `opensearch.service` that runs another program, or anything already answering on its port. On later runs it keeps the install's cluster name and data directory.
- otel-desktop-viewer listens only on `localhost`. Start it with `--host` on an address the VM can reach, and set `otelcol_desktop_viewer_endpoint` to it, or set `otelcol_install: false`. It accepts data from anyone who can reach it.
