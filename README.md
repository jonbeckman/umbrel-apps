# Jonathan's Apps

Community app store for umbrelOS 2. Store id `jonbeckman`. The Umbrel UI shows it as **Jonathan's Apps App Store**.

Images are built from this repository and pulled from public GHCR packages. Base images are official ones, digest-pinned. Renovate opens pull requests for image and GitHub Action bumps. Digest, patch, and minor updates merge after lint when no review thread is open. Major updates wait.

The default branch of this repository is `master`.

## Add the store

On the Umbrel: **App Store → ⋯ → Community App Stores → Add**, and paste:

```
https://github.com/jonbeckman/umbrel-apps
```

Open that store from the same menu and install an app the same way as an official one.

## Apps

| App | ID | Version | Port | What it does |
| --- | --- | --- | --- | --- |
| GitHub Runner | `jonbeckman-github-runner` | 0.1.10 | 3500 | Self-hosted Actions runners for private repositories. One fresh container per job, inside a Docker daemon private to the app. |
| Grafana Alloy | `jonbeckman-grafana-alloy` | 0.1.11 | 3501 | Host metrics, container metrics, container logs, runner `/metrics`, and an internal OTLP receiver, shipped to Grafana Cloud. |
| Cursor Worker | `jonbeckman-cursor-worker` | 0.1.8 | 3502 | Cursor cloud agents on this Umbrel. A My Machines worker named `umbrel`. |
| Scrypted | `jonbeckman-scrypted` | 0.1.2 | 3503 | Home video and HomeKit. Host network so `_hap._tcp` reaches the LAN. HTTP is 11081, HTTPS is 11443. |
| qbitwebui | `jonbeckman-qbitwebui` | 0.1.0 | 3504 | Web UI for the official qBittorrent app. Talks to `qbittorrent_server_1:8080`. Downloads are the `umbrel-downloads` slot, read-only. |
| Orca | `jonbeckman-orca` | 0.1.7 | 3505 | Headless Orca server. Clients pair over a websocket on the Tailscale address, port 6768. The tile is a pairing note. |
| T3 Code | `jonbeckman-t3code` | 0.1.11 | 3506 | Unofficial packaging of T3 Code. The tile opens T3 Code's web UI through a proxy. Pairing links use Tailscale Serve on port 8443. Port 3773 is published only on the tailnet IPv4. |

GitHub Runner, Grafana Alloy, and Cursor Worker keep their pages on the Umbrel Docker network. Those pages are behind the Umbrel login (`PROXY_AUTH_ADD`). Scrypted uses the host network, so its process listens on the host; the tile on 3503 is still behind the Umbrel login. Orca has no web UI. The tile on 3505 is a pairing note, also behind the Umbrel login. The websocket is published only on `100.114.244.65:6768`. The tile on 3506 is T3 Code's web UI, proxied behind the Umbrel login. T3's own sign-in still applies, and the pairing page is `/_umbrel/pair`. Pairing links use `https://umbrel.skate-pence.ts.net:8443`. Docker publishes port 3773 only on `100.114.244.65`.

### GitHub Runner

Labels are `self-hosted`, `umbrel` (or `umbrel-docker` for Docker-for-jobs), `Linux`, and `X64`.

The runner image starts from `ghcr.io/actions/actions-runner` and adds zstd, build-essential, `gh`, the Docker Compose plugin, Node 24.15.0, and Nub 0.9.6. `nubjs/setup-nub@v0.6.0` with `nub-version: 0.9.6` still runs. The image seeds `$RUNNER_TOOL_CACHE/nub/0.9.6/$RUNNER_ARCH` from the preinstalled copy when that directory is empty, which is the action's existing fast path.

Nub's content store is `npm_config_store_dir` plus `/v1`. Checked with Nub 0.9.6: `npm_config_store_dir=/tmp/nub-store-test nub store path` prints `/tmp/nub-store-test/v1`. The metadata cache is `NUB_CACHE_DIR` (`nub config get cache-dir`). Each repository gets its own directory on the Umbrel disk:

```
data/cache/<owner>__<repo>/
  nub-store/       npm_config_store_dir  (Nub uses nub-store/v1)
  nub-cache/       NUB_CACHE_DIR
  ms-playwright/   PLAYWRIGHT_BROWSERS_PATH
  e2e/             E2E_CACHE_DIR
  toolcache/       RUNNER_TOOL_CACHE
  xdg-data/        XDG_DATA_HOME
  xdg-cache/       XDG_CACHE_HOME
```

Repositories do not share that tree. It is deleted once a week, and only while no runner container is alive.

Images a job pulls through Docker for jobs stay in `data/dind`. That directory is the private daemon's `--data-root`, so they are still there for the next job. The weekly wipe does not remove them.

Workflow tweaks for jobs on this runner:

- `nubjs/setup-nub`: set `cache: false` and `package-manager-cache: false`. The action's cache input uploads the store to GitHub and downloads it again. Nub already reads the on-disk store.
- `actions/setup-node`: leave `cache` unset or `false` for the same reason.
- If the job wants Node 24.15.0, set `provision-node: false` on setup-nub. A different Node version is downloaded once into that repository's tool cache.
- Do not set `PLAYWRIGHT_BROWSERS_PATH=0`. The browser download then stays in `ms-playwright/`.
- Do not point `E2E_CACHE_DIR` at the checkout. The app sets an absolute directory, which replaces tester-army e2e's `cache.dir`.

Example:

```yaml
jobs:
  test:
    runs-on: [self-hosted, umbrel]
    steps:
      - uses: actions/checkout@v4
      - uses: nubjs/setup-nub@v0.6.0
        with:
          nub-version: 0.9.6
          cache: false
          package-manager-cache: false
          provision-node: false
```

Jobs that need a Docker daemon use `runs-on: [self-hosted, umbrel-docker]` and Docker for jobs, which stays off until you type `docker` on the setup page. The private daemon is privileged. A job with that socket can reach the host. Turn it on only when every workflow in the selected repositories is yours.

Fine-grained tokens are per resource owner. Save one whose resource owner is the **SolZeroAI** organization and one whose resource owner is the **jonbeckman** user. The first repository to add is `SolZeroAI/janus`.

Each token:

- Fine-grained (`github_pat_...`). Classic `ghp_` tokens are refused.
- Resource owner: `SolZeroAI` or `jonbeckman`, matching the name you type on the page.
- Repository access: only the private repositories this runner should serve.
- Repository permissions: **Administration: Read and write**, **Actions: Read-only**. Metadata is added on its own. Nothing else.
- For the organization token, approve it in the SolZeroAI org if GitHub asks.

Public repositories are refused. If a served repository becomes public, its runners are stopped. Jobs whose head repository is a fork, including `pull_request_target`, are left in GitHub's queue.

Parallel jobs default to 2 and cap at 4. Memory per job is half of the machine divided by the cap, at least 1 GB and at most 8 GB, with no extra swap. On this 8 GB NUC at the default cap that is 2 GB per job. CPU is shared by weight (`cpu_shares: 256` on the private daemon) with no hard quota.

The manager listens on port 3500 inside the Umbrel docker network. `/metrics` is readable there so Alloy can scrape `jonbeckman-github-runner_manager_1:3500`. The rest of the API answers only the app proxy, the bridge gateway, and loopback. Logs are JSON on stdout. The token file is `data/manager/state.json`, mode 0600. A runner container receives only its JIT config.

Before uninstalling: **Remove runners from GitHub** on the setup page, then revoke both tokens.

### Grafana Alloy

Official `grafana/alloy` v1.21.0, digest-pinned. Alloy's memory limit is 192 MB. The setup container is capped at 96 MB. `--disable-reporting` is set so Alloy does not phone home to Grafana's usage collector.

It collects:

- Host metrics from `prometheus.exporter.unix` with `/proc`, `/sys`, and `/` mounted read-only. Collectors are cpu, meminfo, loadavg, filesystem, diskstats, netdev, pressure, vmstat, stat, time, and uname, which covers `node_cpu_seconds_total` and the `node_memory_*` series on the dashboard.
- Container metrics from `prometheus.exporter.cadvisor`, relabeled down to CPU, memory, network, OOM, and `container_last_seen`. Container labels are limited to the compose project and service, so environment variables are not turned into metric labels.
- All container logs via `loki.source.docker`, labeled `umbrel_app` from the compose project (the Umbrel app id) and `container`. The Loki source label stays `job=umbrel`.
- Prometheus remote write and Loki push add the external label `host=umbrel`. OTLP is forwarded as received: Alloy v1.21's `otelcol.exporter.otlphttp` has no argument for a resource attribute such as `host.name`, and this app stays at stability `generally-available`.
- The runner manager's `/metrics`.
- OTLP from other apps on `4317` (gRPC) and `4318` (HTTP). Those ports are not published on the host. `exports.sh` sets `JONBECKMAN_GRAFANA_ALLOY_OTLP_GRPC` and `JONBECKMAN_GRAFANA_ALLOY_OTLP_HTTP`.

Alloy does not receive the host Docker socket. The setup container mounts it and exposes a proxy socket that forwards only `GET` and `HEAD`. A unix socket cannot be connected through a read-only file mount, so the host socket itself is not mounted `:ro`; the proxy is the read-only boundary.

On the setup page, paste values from the stack https://rubybandicoot3279.grafana.net (Grafana Cloud → the stack → Connections, US East):

- Prometheus remote_write URL and instance ID (username)
- Loki push URL and instance ID
- OTLP gateway URL and instance ID
- One access-policy token that can write metrics, logs, and traces

They are written to `data/alloy/config.alloy` as mode 0440, owned by uid 473 (the Alloy user). Restart the app after saving. Until credentials are saved, Alloy starts and does not remote-write.

A starter dashboard is `jonbeckman-grafana-alloy/dashboards/umbrel-host-runners.json`. Import it in Grafana and pick this stack's Prometheus and Loki datasources.

### Cursor Worker

My Machines mode, not a team pool. The machine name is `umbrel`. Cursor's reference image in `cursor/cookbook` (`self-hosted-cloud-agent`) is pool mode and starts `agent worker --pool` with a service-account key. This app uses that image's Ubuntu 24.04 toolchain idea and a different entrypoint.

Open the app after installing it. The setup page is behind the Umbrel login.

1. Cursor Dashboard → API Keys. Create a **personal user** API key. Paste it in **Cursor API key**. A service-account key will not connect, because this worker does not pass `--pool`.
2. GitHub → Settings → Developer settings → Fine-grained tokens. Create one whose resource owner is **SolZeroAI** and one whose resource owner is **jonbeckman**. Repository access is only the private repositories in the list. Repository permission: **Contents: Read and write** (Metadata is added on its own). Paste each token in the matching field. Classic `ghp_` tokens are refused.
3. The repository box starts with `SolZeroAI/janus`, `SolZeroAI/alchemy.new`, `SolZeroAI/platform`, `SolZeroAI/mahoraga-giia`, `SolZeroAI/grokcast`, `jonbeckman/grok-bot`, `jonbeckman/spray`, and `jonbeckman/umbrel-apps`. Edit it and press **Save and Restart**. `gtt-app` is not in the list.
4. Leave a password field blank to keep the saved value. The page says **Key saved.** The password box is cleared on purpose. Secrets are `data/state/state.json`, mode 0600.
5. On cursor.com/agents, choose the `umbrel` machine under My Machines. From GitHub, Slack, or Linear, `worker=umbrel` targets it when that Cursor account is linked and the checkout's git remote matches the repository.

The first checkout that clones successfully is the primary repository Cursor shows for the machine. A repository the token cannot read is logged and skipped. The worker keeps running with the others. If the worker process exits, it is started again with backoff. The container itself stays up so the setup page does not crash-loop.

The container runs as uid 1001, memory cap 2048 MB, no Docker socket, no privileged mode. Outbound HTTPS is required to `api2.cursor.sh`, `api2direct.cursor.sh`, `downloads.cursor.com`, `agent-stores.s3.us-east-1.amazonaws.com`, `cloud-agent-artifacts.s3.us-east-1.amazonaws.com`, `github.com`, and `api.github.com`. Nothing inbound is published. `gh` is installed and is not logged in. Git commit name and email are not set. Live workspace (`--connect-workspace`) is off.

### Scrypted

`koush/scrypted:v0.148.0-noble-full`, digest-pinned. Ubuntu Noble is the current `-full` tag and is newer than the Jammy tag on `denny-scrypted` (`v0.122.0-jammy-full`). The container uses `network_mode: host`, a 4 GB memory limit, `cpu_shares: 768`, and `no-new-privileges`. Data is `${APP_DATA_DIR}/data/scrypted` mounted at `/server/volume`.

HTTP is `SCRYPTED_INSECURE_PORT=11081` so it does not take Denny's app proxy port 11080. HTTPS is `SCRYPTED_SECURE_PORT=11443`. The debug port stays at the image default, 10081. The Umbrel tile is port 3503. `app_proxy` sets `APP_HOST: 127.0.0.1`, `APP_PORT: 11081`, and `PROXY_AUTH_ADD: "true"`. umbrelOS 2 reads that block from the host gateway (`readAppGatewayConfig` in getumbrel/umbrel). A host-network container has no address on `umbrel_main_network`, so the gateway uses `127.0.0.1`. The tile port is not 11081 because that gateway also binds `127.0.0.1` on the tile port (`ensureAppLoopbackServer`).

The image config is `ENTRYPOINT ["/init"]` and `CMD ["/bin/sh", "-c", "ulimit -c 0; exec npm --prefix /server exec scrypted-serve"]` (amd64 config blob `sha256:22c17b949a68b3a79e7cfb6e8d814a789a2f18d054db3c1ff27231115ad27d36`). Compose drops that CMD when `entrypoint` is set, so `server` sets the same `command`. `hooks/import-volume.sh` then runs `/init` with those arguments. On install, `packages/umbreld/source/modules/apps/apps.ts` `#install` rsyncs the whole app folder into `app-data/<id>` (`rsync --archive`, which keeps the script executable). `APP_DATA_DIR` is `${UMBREL_ROOT}/app-data/<id>` (`legacy-compat/app-script`). Updates copy only `docker-compose.yml`, templates, `exports.sh`, `torrc`, `hooks`, and then `umbrel-app.yml`, so the script lives in `hooks/` and is mounted from `${APP_DATA_DIR}/hooks/import-volume.sh`.

`SCRYPTED_DOCKER_AVAHI` is unset. Upstream's host-network option starts a second avahi and tells you to stop the host daemon. That daemon publishes `umbrel.local`. HomeKit's own advertiser publishes `_hap._tcp` on the host network.

Import steps are in `jonbeckman-scrypted/README.md`. Short version: stop both apps, delete the empty database this app created on first start, copy Denny's volume to `/Home/scrypted-import-from-denny/scrypted` (Umbrel rejects a custom mount under `/Apps`), add a read-only custom folder on service `server` at `/import` whose folder is that Home path, then start this app. The copy runs only when this volume has no `scrypted.db/CURRENT` and `/import` has one. The source is not modified. Scrypted's migration doc treats a `volume` directory copy as the move from an older install, including v0.122.0; set **Scrypted Server Address** to this Umbrel's LAN address afterward.

### qbitwebui

`ghcr.io/mkbula/qbitwebui:2.45.0`, digest-pinned. That digest is the one `latest` and the tag `2.45.0` both resolved to (`sha256:16902a917228443595d5faf5953d38e8a635d57b6054dbd7dbd86d49d4d6c782`). The GitHub release tag is `v2.45.0`. The process listens on 3000 and logs `Server running on port 3000`. The Umbrel tile is 3504, behind the Umbrel login. Nothing is published on the host.

It depends on the official `qbittorrent` app. Add an instance whose URL is `http://qbittorrent_server_1:8080`. That is the qBittorrent container on `umbrel_main_network`, WebUI port 8080. `extra_hosts` maps `host.docker.internal` to `host-gateway`, so `http://host.docker.internal:8094` reaches the qBittorrent tile on the host. qBittorrent's default WebUI login is `admin` / `adminadmin` unless it was changed. Its post-start hook whitelists `10.21.0.0/16`, so Skip authentication works for the container URL. qbitwebui has no default account. The first person to register is the admin. `defaultUsername` and `defaultPassword` are empty.

`ENCRYPTION_KEY` is `${APP_SEED}`. umbreld sets that before compose: HMAC-SHA256 of `app-jonbeckman-qbitwebui-seed` with the Umbrel seed (`derive_entropy` in `legacy-compat/app-script`). It is 64 hex characters, which clears qbitwebui's 32-character minimum. The salt file is `/data/.salt` on `${APP_DATA_DIR}/data`.

Downloads follow the official qBittorrent app. Compose mounts `${UMBREL_ROOT}/data/storage/downloads` at `/downloads` read-only and sets `DOWNLOADS_PATH=/downloads`. The manifest has `permissions: [STORAGE_DOWNLOADS]` and a `folderAccess` entry with id `umbrel-downloads` on service `web`. umbrelOS 2 rewrites `/data/storage/downloads` to `/home/Downloads` and treats that mount as the `umbrel-downloads` slot. When the slot's source is `/External/hudson/downloads`, that directory is the one mounted at `/downloads`. The slot is per app, so set this app's Downloads folder to the same path qBittorrent is using. Details are in `jonbeckman-qbitwebui/README.md`.

### Orca

`ghcr.io/jonbeckman/orca`, built here from `debian:12-slim` with Orca server v1.4.284 baked in. The archive checksum is `ed9885a892e59f373a0d192e982d1d56b60b9e776133d5c20bdcad9a744c11fa` from `orca-server-sha256sums.txt` on that release. The first push to `master` pins the image digest and bumps this app's version. Until that commit, compose names `ghcr.io/jonbeckman/orca:0.1.0` with a `pinned-by-ci` comment.

The container is `jonbeckman-orca_server_1`. That name is set in compose so it stays off the hand-made container `orca-server`. Stop `orca-server` first. Both want `100.114.244.65:6768`.

There is no Orca web UI. umbrelOS still requires a `port`, and this store's lint requires `app_proxy` with `PROXY_AUTH_ADD`. The tile is port 3505, a static note served by the `info` container on the Umbrel network. The server container is on `orca_private` and publishes `6768` only on `ORCA_ADDRESS` (default `100.114.244.65`). `exports.sh` sets that variable before compose. The process runs:

```
/opt/orca-server/bin/orca-ide serve --port 6768 --pairing-address "$ORCA_ADDRESS" --supervise
```

`--allow-public` is absent. `--bind` is absent because the Tailscale address is not an interface inside the container. Docker's port publish is the host bind. `tty: true` is set because `--supervise` hides the pairing URL when stdout is not a terminal. The URL is read with `sudo docker logs jonbeckman-orca_server_1 2>&1 | grep -i pair`, then pasted into Orca desktop → Remote Orca Servers → Add Server. Agent logins are `orca-ide account add --agent claude` inside the container.

The server runs as root with `/var/run/docker.sock` and `/home/umbrel` mounted at `/host/umbrel`. That is host access. `HOME=/root` and `/opt` persist under `${APP_DATA_DIR}`. The entrypoint copies the baked tree to `/opt/orca-server` when the persisted copy's version marker differs, because the volume hides the image's `/opt`. `ORCA_TELEMETRY_DISABLED=1`. Memory is `2g` with `memswap_limit: 2g`. Restart is `unless-stopped`.

Details, including why a container-only environment override does not move the published port, are in `jonbeckman-orca/README.md`.

### T3 Code

Unofficial packaging of [T3 Code](https://github.com/pingdotgg/t3code) v0.1.15 (MIT source). This store is not affiliated with or endorsed by T3 Tools, Inc. The icon is original. `ghcr.io/jonbeckman/t3code` is built here from `debian:12-slim`. The archive checksum is `ea80913cdfb6c823614cac110dc86b32dc7a9fb3369cedacea029ef08414e7a4`. Compose names `ghcr.io/jonbeckman/t3code:0.1.10` with no digest. The Images workflow builds that tag and pins the digest.

umbrelOS requires a `port`, and this store's lint requires `app_proxy` with `PROXY_AUTH_ADD`. `app_proxy` points at the `info` container on 3506, behind the Umbrel login, and `info` reverse-proxies T3's web app and WebSockets to `jonbeckman-t3code_server_1:3773` over `t3_private` (`info` joins both `default` and `t3_private`). `default` has `gw_priority: 1`, so Docker Engine 28 and newer use the Umbrel network as the default route. The tile also allows the first host of every connected non-loopback network, which covers the Umbrel gateway when an older engine picks `t3_private` instead. Pairing is the page `/_umbrel/pair`. The server container is on `t3_private` only and publishes `3773` directly only on `T3_ADDRESS` (default `100.114.244.65`). Pairing links use `T3_BASE_URL` (default `https://umbrel.skate-pence.ts.net:8443`). An empty `T3_BASE_URL` keeps `http://$T3_BASE_HOST:3773`. `exports.sh` sets these before compose. The server hostname is `umbrel`. Inside the container the process runs:

```
t3 serve --host 0.0.0.0 --port 3773 --base-dir /data
```

`--host 0.0.0.0` is the container listen address. The host publish is the Tailscale IPv4. v0.1.15 `t3 serve` prints a startup pairing token on stdout, and a `Connection string:` line that is only the listen URL. `serve.mjs` drops `Token:`, `Pairing URL:`, `App link:`, and the QR code before they reach the container log. The tile creates a later link with `t3 auth pairing create --base-url $T3_BASE_URL` (`--json --ttl 15m`) and returns it only on the HTTP response. v0.1.15 `isTailnetHost` accepts a `*.ts.net` name and Tailscale IPv6 (`fd7a:115c:a1e0::/48`). It does not accept `100.64.0.0/10`, and `peerOrigin` rejects that plain-http address with `PeerLinkError`. The server's `/etc/hosts` maps `mayflower.skate-pence.ts.net` to `MAYFLOWER_TS_IP` (default `100.103.226.18`) and `umbrel.skate-pence.ts.net` to `T3_ADDRESS`, so those HTTPS names resolve on the private bridge.

Node.js 22.22.0 and OpenCode 2.4.3 (`@opencode/cli`) are in the image. OpenCode 1 is not. On first start the entrypoint writes `/data/.config/opencode/opencode.json` for Splash at `OPENCODE_SPLASH_BASE_URL` (default `https://mayflower.skate-pence.ts.net:8000/v1`) when that file is missing. The same start fills `/data/userdata/settings.json` when `linkedEnvironmentsEnabled`, `addProjectBaseDirectory`, or `providerInstances.opencode.enabled` is absent. The filled values are `true`, `/data/projects`, and OpenCode enabled. A value already in the file is not replaced. `T3CODE_ENVIRONMENT_LABEL=umbrel` names the environment when `environmentName` is empty. The environment id is the UUID at `/data/userdata/environment-id`. Antigravity is not preinstalled. T3 Code downloads its managed runtime to `/data/tools/antigravity-acp/linux-x64/` when that provider is enabled. Details are in `jonbeckman-t3code/README.md`.

The server runs as uid 1000. Memory is `2g` with `memswap_limit: 2g`. There is no privileged mode, no Docker socket, and no `/home/umbrel` mount. `HOME` and `T3CODE_HOME` are `/data`. Projects are `/data/projects`. `T3CODE_SERVER_BROWSER_SANDBOX=0`.

## Images

| Image | Built here | Base |
| --- | --- | --- |
| `ghcr.io/jonbeckman/github-runner-manager` | yes | `node:22-alpine` |
| `ghcr.io/jonbeckman/github-runner-image` | yes | `ghcr.io/actions/actions-runner` and `node:24.15.0-bookworm-slim` |
| `ghcr.io/jonbeckman/grafana-alloy-setup` | yes | `node:22-alpine` |
| `ghcr.io/jonbeckman/cursor-worker` | yes | `ubuntu:24.04` and `node:24.15.0-bookworm-slim` |
| `ghcr.io/jonbeckman/orca` | yes | `debian:12-slim` |
| `ghcr.io/jonbeckman/t3code` | yes | `debian:12-slim` and `node:22.22.0-bookworm-slim` |
| `docker:29.9.1-dind` | no | Docker official |
| `grafana/alloy:v1.21.0` | no | Grafana official |
| `koush/scrypted:v0.148.0-noble-full` | no | Scrypted official |
| `ghcr.io/mkbula/qbitwebui:2.45.0` | no | qbitwebui official |

Built images are `linux/amd64` only. The NUC is x86_64, and the Nub archive pinned in the runner Dockerfile is `nub-linux-x64`.

Pull requests run the store lint (`node scripts/lint-store.mjs`) and build the six images without pushing them. There is no formatter and no typechecker in this repository, so CI does not run those. A push to `master` that changes an image source pushes the images to GHCR and commits digest pins into the compose files. That commit also bumps the app `version`, because a digest pin alone would not show up as an Umbrel update. The `ghcr.io/jonbeckman` tag in compose moves to the new version so the next pin still finds it. Until that commit lands, compose may name an image by tag with a `# pinned-by-ci` marker. The GHCR packages must be public or the pull is unauthorized.

The workflow tries to mark the six packages public. If it cannot, open each package under GitHub → Packages and set the visibility to public. The Umbrel has no registry credentials.

Base image digests in the Dockerfiles and compose files are pinned now. Our image digests are pinned by the workflow after the first green build on `master`.

## How updates flow

Umbrel offers an app update only when `version` in that app's `umbrel-app.yml` changes on `master`. A weekly Umbrel routine, Sundays around 3 AM ET, installs the updates the Umbrel is showing. A merge that does not change `version` does not update an install that is already there.

Renovate opens a pull request when a third-party image (`koush/scrypted`, `grafana/alloy`, `docker`, `ghcr.io/mkbula/qbitwebui`) or a GitHub Action changes. It does not edit `version`. The App version workflow does, on Renovate branches only:

- Compare the pull request with `master`. If a compose image ref changed, set `version` from the **master** version: one patch, or one minor (patch reset to 0) when an image's major or minor increased. A re-run sees that version already and does not bump again.
- Set `releaseNotes` to the image change, and the version in the table above.
- Run the store lint and publish `lint` and `version-bump` on that commit. A push with `GITHUB_TOKEN` does not start a new workflow, so the lint workflow would never see this commit. The checks are posted on the commit directly.

Digest, patch, and minor updates carry the `automerge` label. The workflow arms GitHub auto-merge when those checks are green and there is no unresolved review thread, and no open "changes requested" review, from @jonbeckman, Bugbot (`cursor[bot]` or a login containing `bugbot`), or a lint/format bot. Major updates are labeled `major` and stay open. Resolving the last thread does not by itself wake the workflow; a new review or comment does.

Images this repository builds are not Renovate's job. The Images workflow on `master` pushes them to GHCR, writes the digest into compose, and bumps that app's version in the same commit. That is the commit the Umbrel can see. `koush/scrypted` is not built here, so a Renovate digest bump does not need that workflow.

## What this was checked against

- [getumbrel/umbrel-community-app-store](https://github.com/getumbrel/umbrel-community-app-store): `umbrel-app-store.yml` (`id`, `name`) and app directories prefixed with that id.
- umbrelOS manifest handling in `getumbrel/umbrel` (`schema.ts`, app install script): `manifestVersion` is a semantic version and must be less than or equal to the running umbrelOS (2.0.0 here, so `1.1` is fine). Updates copy `docker-compose.yml`, `exports.sh`, `hooks`, and then `umbrel-app.yml`. `app_proxy` uses `APP_HOST` of the form `<app-id>_<service>_1` for a container on the Umbrel network. For a `network_mode: host` service, umbrelOS 2's gateway runs on the host (`readAppGatewayConfig`, `resolveAppTarget`): an IP is used as-is, so `APP_HOST` is `127.0.0.1`. `ensureAppLoopbackServer` binds that same host on the manifest `port`, which is why Scrypted's tile port (3503) and its HTTP port (11081) differ. Home Assistant in `getumbrel/umbrel-apps` is the host-network app with no `app_proxy` block, so it has no Umbrel login. This app keeps the block and `PROXY_AUTH_ADD: "true"`.
- Scrypted `server/src/server-settings.ts`: `SCRYPTED_INSECURE_PORT` (default 11080), `SCRYPTED_SECURE_PORT` (default 10443), `SCRYPTED_DEBUG_PORT` (default 10081). The database path is `/server/volume/scrypted.db` (`scrypted-server-main.ts`). The `v0.148.0-noble-full` amd64 image config is `ENTRYPOINT ["/init"]` and `CMD ["/bin/sh", "-c", "ulimit -c 0; exec npm --prefix /server exec scrypted-serve"]`. Compose clears that CMD when only `entrypoint` is set, which is why this app sets `command` too.
- umbrelOS 2 install copies the app folder with `rsync --archive` into `app-data/<id>` (`packages/umbreld/source/modules/apps/apps.ts` `#install`). `APP_DATA_DIR` is that directory (`legacy-compat/app-script`). Updates then copy `hooks` (`copy_app_files` whitelist in the same script), which is why `import-volume.sh` is `hooks/import-volume.sh`.
- Scrypted migration doc (`docs.scrypted.app/maintenance/migration.html`): copying the volume directory is the database move onto another install. Docker install docs: HomeKit uses host networking. Upstream compose: `SCRYPTED_DOCKER_AVAHI=true` on host networking requires stopping the host avahi daemon.
- qbitwebui 2.45.0: `Dockerfile` sets `PORT=3000`, `DATABASE_PATH=/data/qbitwebui.db`, `SALT_PATH=/data/.salt`, and the log line is `Server running on port ${port}`. `src/server/utils/crypto.ts` requires `ENCRYPTION_KEY` of at least 32 characters. GHCR tag `2.45.0` and `latest` both resolve to `sha256:16902a917228443595d5faf5953d38e8a635d57b6054dbd7dbd86d49d4d6c782`.
- Official `qbittorrent` in getumbrel/umbrel-apps: volume `${UMBREL_ROOT}/data/storage/downloads:/downloads`, `permissions: [STORAGE_DOWNLOADS]`, WebUI on container port 8080, tile port 8094, default login `admin` / `adminadmin`. umbrelOS 2 `patchComposeFile` rewrites `/data/storage/downloads` to `/home/Downloads`. `getFolderAccessSlots` turns a mount of `/Home/Downloads` into the `umbrel-downloads` slot, and a saved source such as `/External/hudson/downloads` replaces the bind. `APP_SEED` is `derive_entropy("app-<id>-seed")` in `legacy-compat/app-script`.
- T3 Code v0.1.15 `t3-0.1.15-linux-x64.tar.gz` checksum `ea80913cdfb6c823614cac110dc86b32dc7a9fb3369cedacea029ef08414e7a4`, confirmed by hashing the archive. The archive root is `t3-0.1.15-linux-x64/`. `t3` is an ELF with `RUNPATH` `$ORIGIN/lib` (`libatomic.so.1` is in the archive) and needs `libstdc++.so.6` and `libgcc_s.so.1` from the system. `t3 serve --help` lists `--host`, `--port`, and `--base-dir`, and says serve prints pairing details. A local run printed `Token:`, `Pairing URL:`, and `App link:` on stdout and a QR code; those values were not on any other line. `t3 auth pairing create --help` lists `--base-url` and `--json`. While that server was running, `t3 auth pairing create --base-dir <dir> --base-url http://127.0.0.1:<port> --json --log-level error` wrote a `pairUrl` of `http://127.0.0.1:<port>/pair#token=...` and an `expiresAt`, and wrote nothing to stderr. `DEFAULT_PORT` in `apps/server/src/config.ts` at tag v0.1.15 is 3773. `closeNonPrivateNetworkConnections` runs only when `privateNetworkOnly` is set, which an explicit `--host` does not set. `@opencode/cli@2.4.3` prints `opencode v2.4.3` and its linux-x64 binary needs glibc 2.17. Node in the image is 22.22.0.
- Orca v1.4.284 `orca-server-linux-x64.tar.gz` checksum `ed9885a892e59f373a0d192e982d1d56b60b9e776133d5c20bdcad9a744c11fa` from `orca-server-sha256sums.txt`, confirmed by hashing the archive. The archive root is `orca-server-1.4.284-linux-x64/`, and `bin/orca-ide` is a shell wrapper around the bundled Node. `orca-ide serve --help` lists `--port`, `--bind`, `--pairing-address`, `--allow-public`, and `--supervise`. A local run of that binary printed `public addresses are refused` without `--allow-public`, bound `0.0.0.0` inside the process, and advertised `ws://100.114.244.65:<port>`. With `--supervise` and no TTY it printed `Pairing URL: hidden because this supervised server is not writing to a terminal`. With a TTY it printed `Pairing URL: orca://pair?...`. `debian:12-slim` amd64 manifest digest `sha256:311f7a192fd9a92b165a86b32fa3aae9005b11849bfb1db2d4fd784559ee464f`. umbrelOS `AppManifestSchema` requires `port` even when the app has no web UI (`packages/umbreld/source/modules/apps/schema.ts`). `patchComposeFile` sets `container_name` to `<app-id>_<service>_1` only when compose left it empty.
- Nub 0.9.6 docs and the published `nub-linux-x64.tar.gz.sha256` (`77220dc6deb6ebbdb0a282c61b80a157e32016e088f3632d8fb4bf74a931e4ce`), confirmed by running the binary.
- `nubjs/setup-nub` `v0.6.0` `action.yml`: an exact nub version already at `$RUNNER_TOOL_CACHE/nub/<version>/$RUNNER_ARCH/bin/nub` is reused.
- tester-army e2e docs: replay files live under `.e2e/cache` or `E2E_CACHE_DIR`; browser binaries follow Playwright's `PLAYWRIGHT_BROWSERS_PATH`.
- Cursor docs for Self-Hosted Machines and My Machines (`https://cursor.com/docs/cloud-agent/self-hosted` and the My Machines guide), the CLI parameters page, and the cookbook image at `cursor/cookbook` `self-hosted-cloud-agent/docker/Dockerfile` (pool entrypoint, not used here). The image built here installs CLI `2026.10.22-27dcf5f`. `agent worker --help` puts worker flags before `start` and `--verbose` on `start`. That CLI defaults `--idle-release-timeout` to 3600; this app passes 0 so the machine stays connected until it is stopped. Connected status is the `cursor_self_hosted_worker_connected` metric. `/readyz` is 503 while a session is running, so it is not the connected signal.

`zot24/umbrel-apps` has no license file. The runner follows that app's design (JIT containers, private repos, fork refusal, memory split, app_proxy setup page) and is an independent implementation. See `NOTICE`.

## Review of the zot24 runner

Read before this tree was written. Their repository has no `LICENSE` (the license API returns 404), so none of their source, tests, or HTML was copied.

What that code does that matters here:

- The setup page loads Google Fonts (`fonts.googleapis.com` and `fonts.gstatic.com`). Opening it contacts Google. This store's pages have no third-party assets and send a Content-Security-Policy. Scripts are files on the same origin (`script-src 'self'`). The policy does not allow inline scripts.
- Other outbound calls are GitHub's API, plus a redirect to fetch a job's log blob. The token is not sent to that blob host. This manager does not download job logs.
- Their client identified itself as `zot24-github-runner`. This one uses `jonbeckman-github-runner`.
- The private Docker daemon is privileged. That is required for `docker:dind` and it is the sharp edge of the app. Docker-for-jobs is off until the setup page is given the word `docker`. A job that holds that socket can control that daemon.
- They `docker exec` into the job container to read step logs. This manager does not.
- The page can show the last four characters of a token. The API does not return the token. Classic tokens are refused. A registration-token request is used only as a permission check and the body is discarded. JIT config is not written to the logs.
- Public repositories are refused, and runners for a repository that later becomes public are stopped. Fork jobs, including a missing head repository and `pull_request_target`, are skipped.
- The private network has inter-container communication off. The runner app does not mount the host Docker socket. `/metrics` is the only manager route a sibling container can call, and the port is not published on the host.

## Not checked on an Umbrel

CI lints the store and does not start umbrelOS. Still unchecked on the NUC: installing the store, Umbrel login in front of the setup pages, a privileged `dind` job, whether `prometheus.exporter.cadvisor` returns useful numbers without a privileged Alloy container, whether Alloy accepts the unconfigured config and the OTLP receivers at stability `generally-available`, the real tester-army e2e binary honoring an absolute `E2E_CACHE_DIR`, GHCR packages actually being public, Alloy staying under 192 MB resident and the setup container staying under 96 MB, and whether the Cursor worker connects with a personal API key and clones the private repositories. The worker image does build, and `agent worker --help` on that image matches the flags this app passes.

Also unchecked on the NUC: installing Scrypted, the Umbrel login in front of port 3503, HomeKit `_hap._tcp` showing up on a Mac after the move, whether the HomeKit advertiser and the host `avahi-daemon` can both hold UDP 5353, opening a v0.122.0 `scrypted.db` in v0.148.0, and the custom-folder screen accepting `/Home/scrypted-import-from-denny/scrypted` as the `/import` source. `/Apps` is not a valid custom-mount source. The image digest was read from the registry; the container was not started here.

Also unchecked on the NUC: installing qbitwebui, the Umbrel login in front of port 3504, `ENCRYPTION_KEY` actually receiving `APP_SEED` from umbreld, and the Downloads slot resolving to `/External/hudson/downloads` after that folder is selected on this app. The image digest was read from the registry. The container was not started here.

Also unchecked on the NUC: installing Orca, the Umbrel login in front of port 3505, Docker publishing `100.114.244.65:6768` while `orca-server` is stopped, and `orca-ide account add --agent claude` against a real Claude login. The image was built from this Dockerfile on the builder. A container with `ORCA_ADDRESS=127.0.0.1` copied the tree onto an empty `/opt` volume, printed a pairing URL under `tty` plus `--init`, refused `ORCA_ADDRESS=0.0.0.0`, and accepted a TCP connection on the published host port. That run did not use `100.114.244.65` and was not on the Umbrel. The GHCR digest does not exist until the Images workflow pushes `ghcr.io/jonbeckman/orca`.

Also unchecked on the NUC: installing T3 Code, the Umbrel login in front of port 3506, Docker publishing `100.114.244.65:3773`, a pairing link opened from another tailnet device, and OpenCode reaching Splash on mayflower. The tile proxy (`proxy.mjs`) was run here with the real v0.1.15 `t3` binary through `jonbeckman-t3code/server/smoke-t3.mjs` (HTTP, pairing, cookie sign-in, `/ws` accepted, foreign Origin refused), without umbrelOS's gateway in front. The Umbrel gateway hop and the dual-network compose are not covered on an Umbrel. The v0.1.15 archive was hashed and the CLI was run here. The image was built from `server/Dockerfile`.
