# Local VMs

Run the API, OpenSearch and nginx in a Lima VM on your Mac, at `https://*.oaworks.test`.

- [Create a VM](#create-a-vm)
- [Access your local API instance](#access-your-local-api-instance)
- [Share it with a colleague](#share-it-with-a-colleague)
- [Edit the code in VS Code](#edit-the-code-in-vs-code)

## Create a VM

```bash
# Install the tools you need
brew install lima ansible dumbpipe puma/puma/puma-dev ctrlspice/otel-desktop-viewer/otel-desktop-viewer

# Create your VM
limactl start --name=oaworks --memory=4 --mount-none --containerd=none --tty=false \
  --set='.portForwards=[{"guestPort":6290},{"guestIP":"0.0.0.0","guestIPMustBeZero":false,"proto":"any","ignore":true}]' \
  template:ubuntu-22.04
```

Now, and whenever you make or pull changes to `deploy/`, run:

```bash
# Deploy the server inside your VM
cd deploy/ansible && ansible-playbook -i inventory.lima.yml site.yml
```

## Access your local instance

Once, set up puma-dev:

```bash
sudo puma-dev -setup
puma-dev -install
mkdir -p ~/.puma-dev
# access your VM
echo 6290 > ~/.puma-dev/oaworks
# access a colleagues VM shared with you
echo 6291 > ~/.puma-dev/oashare
```

| URL | What |
| --- | --- |
| https://api.oaworks.test | The API (also at `bg.api.oaworks.test` and `test.api.oaworks.test`) |
| https://idx.oaworks.test | OpenSearch: log in as `oaworks`, password `oaworks` |
| https://static.oaworks.test | The API's static files |

Run [OTel Desktop Viewer](https://github.com/CtrlSpice/otel-desktop-viewer) on your mac to see the VM's traces, logs and metrics.

## Share it with a colleague

Create a peer-to-peer link that lets your colleagues view the API service in your VM at `*.oashare.test` on their machine.

### On your mac

You run the `oashare start` command and give the command it prints to a colleague. It will look like:

```bash
$ limactl shell oaworks oashare start
Sharing started. Your colleague runs:
dumbpipe connect-tcp --addr 127.0.0.1:6291 endpointabc123abc123abc123abc123abc123abc123abc123abc123abc123a
```

### On their mac

They must have puma-dev set up on their machine. If in doubt run:

```bash
sudo puma-dev -setup
puma-dev -install
mkdir -p ~/.puma-dev
# access a colleagues VM shared with you
echo 6291 > ~/.puma-dev/oashare
```

They run your `dumbpipe` command:

```bash
dumbpipe connect-tcp --addr 127.0.0.1:6291 endpointabc123abc123abc123abc123abc123abc123abc123abc123abc123a
```

Now they can visit your VM's api service at `https://api.oashare.test`, or your VM's OpenSearch at `https://idx.oashare.test`.

Anyone with the command can reach your API and OpenSearch while you share. Treat it like a password.

### Other `oashare` commands

Run the following from inside the VM, or prefix with `limactl shell oaworks ` to run from your mac:

```bash
# Start or resume sharing, print the connection URL
oashare start
# Stop sharing & prevent access. Does not change the connection URL
oashare stop
# Change the connection URLm
oashare rotate
```

## Edit the code in VS Code

The API's code lives in the VM, at `/home/oaw/api`. To edit it as `oaw`, once:

1. Add this line to the top of your Mac's `~/.ssh/config`, unless it already includes `~/.lima/*/ssh.config`:
   ```
   Include ~/.lima/oaworks/ssh.config
   ```
   And this to the bottom:
   ```
   Host oaworks-local
     HostName localhost
     User oaw
     ProxyJump lima-oaworks
     IdentityFile ~/.lima/_config/user
     IdentitiesOnly yes
     HostKeyAlias lima-oaworks
     UserKnownHostsFile ~/.lima/oaworks/ssh.known_hosts
   ```
2. In VS Code, install the [Remote - SSH extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-ssh), run **Remote-SSH: Connect to Host…**, choose `oaworks-local` and open `/home/oaw/api`.

Then, in VS Code's terminal, leave this running while you work:

```bash
npm run watch
```

When you save a file in `worker/src` or `server/src`, it rebuilds the API, and prints a line once the API has restarted with your change. For any other change, such as to the settings or `client`, run `npm run build`.

## When something's wrong

- **`*.oaworks.test` doesn't load:** puma-dev isn't running, often because something else holds port 80 or 443. Find it with `sudo lsof -nP -iTCP:80 -iTCP:443 -sTCP:LISTEN`, stop it, then run `puma-dev -uninstall && puma-dev -install`.
- **`dumbpipe` fails with `wrong prefix, expected node`:** update your version with `brew upgrade dumbpipe`.
