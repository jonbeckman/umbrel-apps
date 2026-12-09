# T3 Code

Unofficial packaging of [T3 Code](https://github.com/pingdotgg/t3code) for this Umbrel. The archive is `t3-0.1.15-linux-x64.tar.gz` from [v0.1.15](https://github.com/pingdotgg/t3code/releases/tag/v0.1.15) (MIT source, T3 Tools, Inc.). This app is not affiliated with or endorsed by T3 Tools, Inc. The icon in this directory is original. It is not a T3 Code logo.

The image is `ghcr.io/jonbeckman/t3code`, built from `server/Dockerfile`. Compose names the tag `0.1.10` with no digest, the same as `version` in `umbrel-app.yml`. `scripts/pin-images.mjs` looks for `ghcr.io/jonbeckman/t3code:<version>` and fails when the tag is still an older one. The Images workflow on `master` then pins the digest and may bump the app version again.

The T3 web UI is port **3773**, published only as `100.114.244.65:3773:3773`. Pairing links advertise `https://umbrel.skate-pence.ts.net:8443`. The Umbrel tile is port **3506**, behind the Umbrel login. It serves T3's web UI too: the `info` container reverse-proxies it to `server`. See [Tile proxy](#tile-proxy).

## Tile proxy

The tile (`app_proxy`, port 3506) points at the `info` container, which runs `server/info.mjs` and `server/proxy.mjs` (plain Node, no dependencies). Umbrel's login runs first. Then:

| Tile path | Handled by |
| --- | --- |
| `/_umbrel/pair` | pairing page (this container) |
| `/_umbrel/api/pair` (POST) | mints a pairing link |
| `/_umbrel/page.js`, `/_umbrel/healthz` | page script, container health check |
| any other `/_umbrel/...` | 404 here, never forwarded |
| everything else | proxied to `jonbeckman-t3code_server_1:3773` |

The proxy forwards by header and not by a path list. Any request with `Upgrade: websocket` becomes a raw TCP pipe to T3, so `/ws` (the app's RPC socket, which takes `?orchestrationProtocol=2`), and any other upgrade route work, and so does ordinary HTTP such as the SPA, `/api/auth/*`, and `/api/...`. `info` joins `umbrel_main_network` (so the Umbrel gateway reaches it) and `t3_private` (so it reaches the server). The server is not on the Umbrel network, so another app cannot open it. The upstream name is the container name because the service alias `server` is not unique on `umbrel_main_network`. `T3_UPSTREAM` (`host:port`) overrides it.

Auth is unchanged. T3 still requires its `t3_session_*` cookie or a bearer token for its API and for `/ws`, and the only way to get one is a one-time pairing token. There is no no-auth mode. The proxy adds nothing that grants access, and `allowRequest` (loopback, the default-route gateway, the first host of each connected non-loopback network, and this app's proxy IP) still gates every HTTP request and every upgrade.

Origin: `Host` and `Origin` are forwarded as the browser sent them. T3's `isBrowserOriginAllowed` accepts a cookie-authenticated request that carries an `Origin` only when `Sec-Fetch-Site` is `same-origin`, or the Origin's host equals `Host` or `X-Forwarded-Host`. Umbrel's gateway keeps the browser's `Host` and sets `X-Forwarded-Host` to it, so a browser on `umbrel.local:3506`, the LAN IP, or the MagicDNS name passes. A page from another site is refused by T3, and the proxy has no rewrite that would loosen that. The proxy also adds `X-Forwarded-Proto`, `-Host`, and `-For` only when the gateway did not.

Pairing from the tile: `/_umbrel/pair` mints a link at `$T3_BASE_URL/pair#token=...` (default `https://umbrel.skate-pence.ts.net:8443/pair#token=...`) and also shows "Sign this browser in through the tile", the same one-time token at `/pair#token=...` on the tile origin. An empty `T3_BASE_URL` keeps `http://$T3_BASE_HOST:3773/pair#token=...`. A browser with no `t3_session_*` cookie that loads a T3 HTML page also gets a small "Need a pairing link?" pill that links to `/_umbrel/pair`. Set `T3_TILE_PAIR_LINK=0` on `info` to turn the pill off. A paired browser gets T3 unchanged.

A pairing link opened on the tile is plain `http`. T3 sets its session cookie without `Secure` for that origin, which is the same as on `:3773`. Both are tailnet or LAN only.

Check it without Docker: unpack the release archive, then `node jonbeckman-t3code/server/smoke-t3.mjs /path/to/t3`. It starts `t3 serve` and the tile on loopback and exercises HTTP, the pairing route, cookie sign-in, and the `/ws` upgrade (accepted with the cookie and a same-host Origin, refused with a foreign Origin or without the cookie). `node --test jonbeckman-t3code/server/info.test.mjs jonbeckman-t3code/server/settings.test.mjs` runs (`info.test.mjs` imports `proxy.test.mjs`) the unit tests, which use a stand-in upstream.

## Pair

The container name is `jonbeckman-t3code_server_1`. The tile (pairing page and proxy) is `jonbeckman-t3code_info_1`.

Open the tile's pairing page (`/_umbrel/pair`), press **Create pairing link**, and open that URL from a browser or the T3 app on the same tailnet. The link looks like `http://umbrel.skate-pence.ts.net:3773/pair#token=...`. It expires in 15 minutes. Treat it like a password. Do not paste it into a log, a chat, or a screenshot.

The page runs this command inside the info container. Checked against the v0.1.15 binary: `t3 auth pairing --help` lists `create`, and `t3 auth pairing create --help` lists `--base-url` as the public base URL for a `/pair#token=...` link.

```
t3 auth pairing create --base-dir /data --base-url "$T3_BASE_URL" --json --ttl 15m --log-level error
```

`--json` is how that command prints a `pairUrl` field instead of a sentence. The info process captures stdout and stderr. It returns `pairUrl` on the HTTP response. It does not write the URL, the token, or the CLI output to its own logs. A failure log is the exit code and the stderr byte count.

v0.1.15 `t3 serve` also prints a startup token on its own stdout (`Token:`, `Pairing URL:`, `App link:`, and a QR code). It also prints `Connection string:` with the listen URL and no token. `serve.mjs` drops the token lines before they reach the container log and writes `suppressed pairing details` once. The connection string is kept. The startup token is not shown on the tile. Use the button.

The tile (pairing page and proxy) answers only loopback, this app's `app_proxy` container, the default-route gateway, and the first host of every directly connected non-loopback network. On umbrelOS 2 the proxy sidecar is not started. The Umbrel gateway connects from the `umbrel_main_network` bridge (often `10.21.0.1`). That address is allowed even when Docker's default route is `t3_private`. Compose sets `gw_priority: 1` on `default` so Docker Engine 28 and newer prefer the Umbrel network as the default route. Another app's container on `umbrel_main_network` is refused.

## Address

`T3_ADDRESS` is only the host address Docker publishes. The default is `100.114.244.65`. It has to be an IPv4 address. `server/entrypoint.sh` rejects a hostname, a wildcard, and anything that is not IPv4, so port 3773 cannot move to `0.0.0.0` or the LAN.

`T3_BASE_URL` is the origin in the pairing link. The default is `https://umbrel.skate-pence.ts.net:8443`. An empty value keeps the older origin, `http://<T3_BASE_HOST>:3773`. `T3_BASE_HOST` is that host. The default is `umbrel.skate-pence.ts.net`. v0.1.15 `isTailnetHost` (`packages/shared/src/hostClassification.ts`) returns true for a name ending in `.ts.net`, and for an IPv6 address in `fd7a:115c:a1e0::/48`. The comment there says shared `100.64.0.0/10` addresses alone do not identify Tailscale. `peerOrigin` in `apps/server/src/peer/PeerLinks.ts` then fails with `PeerLinkError` for plain http that is neither loopback nor a tailnet host. A link of `http://100.114.244.65:3773/...` is that case. The HTTPS Serve URL is an origin T3 accepts. Packets for the direct port still arrive on the IPv4 publish.

The info page checks `T3_BASE_URL` when it is set, and otherwise checks `T3_BASE_HOST`, before it runs `t3`. A `T3_BASE_URL` value must be an `http` or `https` origin with no userinfo, path, query, or hash. A `T3_BASE_HOST` value must be a DNS hostname or an IPv6 address. An IPv4 address, a URL (`http://...`, a slash, a query), and whitespace or control characters are rejected for the host. The page shows the origin and the bind address. It does not write the pairing URL or the token to its logs. A failure log is the exit code and the stderr byte count.

`exports.sh` exports both variables when they are unset. Umbrel sources that file before compose. Compose writes the same defaults again. The port mapping stays on `T3_ADDRESS`:

```yaml
ports:
  - "${T3_ADDRESS:-100.114.244.65}:3773:3773"
```

The info service also receives `T3_BASE_HOST` (default `umbrel.skate-pence.ts.net`) and `T3_BASE_URL` (default `https://umbrel.skate-pence.ts.net:8443`). The server service does not use them.

Set `T3_ADDRESS` in the environment that starts the app to move the published port. Set `T3_BASE_URL` there to change the link. A value saved only as a container environment variable changes the link, or the server's check, and leaves the published port on the previous address.

Inside the container the process is:

```
t3 serve --host 0.0.0.0 --port 3773 --base-dir /data
```

`--host 0.0.0.0` is the listen address in the container network namespace. The Tailscale address is not an interface there. Docker's port publish is the host bind, and it is the Tailscale address only. v0.1.15 sets `privateNetworkOnly` only when no host was given (`apps/server/src/cli/config.ts`). This app passes an explicit host, so that gate is off. Reaching the server still requires the published Tailscale address.

The server container is on the compose network `t3_private`, not on `umbrel_main_network`. Another app cannot open `jonbeckman-t3code_server_1:3773`. The info container is on the Umbrel network so the tile proxy can reach port 3506, and also on `t3_private` to reach the server. 3506 is not published on the host. 3773 is not on the Umbrel network.

## Providers

Node.js is 22.22.0, copied from the official `node:22.22.0-bookworm-slim` image. Debian 12's `nodejs` package is 18. T3 Code's managed provider runtimes need 22.13 or newer.

OpenCode 2 is installed at image build with `npm install -g @opencode/cli@2.4.3`. T3 Code's provider doc says OpenCode 2 ships as `@opencode/cli` and needs 2.0.18 or newer. `opencode --version` prints `opencode v2.4.3`. OpenCode 1 is not installed. The linux-x64 binary links only libc and needs glibc 2.17 or newer, which Debian 12 has.

`OPENCODE_SPLASH_BASE_URL` defaults to `https://mayflower.skate-pence.ts.net:8000/v1`. On startup, if that variable is non-empty and `$HOME/.config/opencode/opencode.json` does not exist, the entrypoint writes that file with Node's `JSON.stringify`. The model is `splash/local/atomicchat-uncensored`. The provider is an OpenAI-compatible Splash endpoint. `apiKey` is the placeholder `splash`. Tailscale Serve on mayflower is what limits access. A file that already exists is not replaced.

OpenCode's driver is off unless settings say otherwise (`DEFAULT_DISABLED_PROVIDER_DRIVERS` in `packages/contracts/src/settings.ts`, v0.1.15). `settings.mjs` writes `providerInstances.opencode` as `{ "driver": "opencode", "enabled": true }` when that instance is absent, and sets `enabled` to true when the instance exists but has no `enabled` key. `enabled: false`, another driver, and every other instance stay. `config.enabled: false` still disables the provider, because v0.1.15 `resolveProviderInstanceEnabled` treats that as off.

The server container is on `t3_private` and uses Docker's DNS, so MagicDNS names do not resolve. Compose adds:

```yaml
extra_hosts:
  - "mayflower.skate-pence.ts.net:${MAYFLOWER_TS_IP:-100.103.226.18}"
  - "umbrel.skate-pence.ts.net:${T3_ADDRESS:-100.114.244.65}"
```

The HTTPS name is unchanged, so the certificate still matches. `MAYFLOWER_TS_IP` is mayflower's tailnet address (`100.103.226.18`). It is not a credential. `exports.sh` exports it when unset.

## Environment identity

v0.1.15 `ServerEnvironment` (`apps/server/src/environment/ServerEnvironment.ts`) stores the environment id as a random UUID in `{baseDir}/userdata/environment-id`. This app passes `--base-dir /data`, so the file is `/data/userdata/environment-id` on the `t3-home` volume. A later start reads that file and does not generate another id. v0.1.13 used the same path. The id is not derived from the hostname or from `/etc/machine-id`.

The values `ad9d35b9249e` and `449d24850af7` are Docker's default hostnames (the first 12 hex digits of the container id). With `environmentName` empty, v0.1.15 `resolveServerEnvironmentLabel` (`ServerEnvironmentLabel.ts`) uses `T3CODE_ENVIRONMENT_LABEL`, then `/etc/machine-info` `PRETTY_HOSTNAME`, then `hostnamectl --pretty`, then `os.hostname()`. This image has none of the first three unless the env is set, so the label was the container hostname and changed on every recreate. Compose sets `hostname: umbrel` and `T3CODE_ENVIRONMENT_LABEL=umbrel` on the server. A non-empty `environmentName` in settings wins over the env. `t3 environment name --reset` removes that key, and the label is `umbrel` again. The old hostname is not written back into `environment-id`: that file, when it already exists under `/data`, is the id to keep.

The info container does not serve the environment descriptor. It shares `/data`, so `t3 auth pairing create --base-dir /data` reads the same id file.

Before `t3 serve`, `settings.mjs` creates `/data/userdata` at mode 0700 and `/data/projects` when that directory is missing. When `/data/userdata/settings.json` is missing it is written at mode 0600:

```json
{
  "linkedEnvironmentsEnabled": true,
  "addProjectBaseDirectory": "/data/projects",
  "providerInstances": {
    "opencode": { "driver": "opencode", "enabled": true }
  }
}
```

`linkedEnvironmentsEnabled` turns on links to other machines. `addProjectBaseDirectory` is where added projects go. `providerInstances.opencode.enabled` turns the OpenCode provider on. A file that already exists is parsed as JSON. A key that is already present is left alone, including `false` and a directory that is not `/data/projects`. Other provider instances stay. The rewritten file is mode 0600. A file that is not a JSON object is left unchanged, and `t3 serve` still starts. The next start fills only keys that are still absent.

Antigravity (Google Gemini) is not preinstalled. In the T3 UI: Settings → Providers → enable Antigravity → install the managed runtime → Sign in (Google OAuth or a Gemini API key). T3 Code downloads that runtime, about 1.25 GiB, to `/data/tools/antigravity-acp/linux-x64/` when you enable it.

`git`, `ssh`, `gh`, `curl`, `tar`, and `gzip` are in the image. `gh` is not logged in. `HOME=/data` and `PATH` includes `/data/.local/bin` and `/usr/local/bin`.

## Data and limits

Compose mounts:

- `${APP_DATA_DIR}/data/t3-home` at `/data` (`HOME` and `T3CODE_HOME`)
- `${APP_DATA_DIR}/data/projects` at `/data/projects`

`hooks/pre-start` creates those directories and chowns them to uid 1000 before compose starts. `t3-home` is mode 0700. The server runs as uid 1000. There is no privileged mode, no Docker socket, and no `/home/umbrel` mount.

The archive is unpacked at `/usr/lib/jonbeckman-t3code`. The binary's `RUNPATH` is `$ORIGIN/lib` (`libatomic.so.1` ships in the archive). `client/` next to the binary is the web UI. `/usr/local/bin/t3` is a symlink to that binary. The checksum is `ea80913cdfb6c823614cac110dc86b32dc7a9fb3369cedacea029ef08414e7a4`.

`T3CODE_SERVER_BROWSER_SANDBOX=0` so a headless browser tab does not fail when unprivileged user namespaces are unavailable. The server memory cap is `2g`, and `memswap_limit` is `2g`. A local `t3 serve` sat near 470 MB resident, and `t3 auth pairing create` peaked near 320 MB, so the info container is `768m` with the same swap cap. Restart is `unless-stopped`.

The Images workflow on `master` builds `ghcr.io/jonbeckman/t3code` tagged with the version in `umbrel-app.yml`, then `scripts/pin-images.mjs` writes that digest onto every `ghcr.io/jonbeckman/t3code:<version>` ref. If that pin changes the file, the same job runs `scripts/bump-for-image-updates.mjs --base HEAD` and bumps the app version again.

## What was checked on the v0.1.15 binary

On the archive itself, after the checksum matched:

- `t3 --version` prints `t3 v0.1.15`.
- `t3 serve --help` lists `--host`, `--port`, `--base-dir`, and `--lan`. The description says serve prints pairing details.
- `t3 auth pairing create --help` lists `--base-url` and `--json`.
- A local `t3 serve --host 127.0.0.1 --port <free> --base-dir <dir>` printed `T3 Code server is ready.`, `Connection string:` (the listen URL, no token), `Token:`, `Pairing URL:`, `App link:`, and a QR code. stderr was empty.
- While that server was running, `t3 auth pairing create --base-dir <dir> --base-url http://127.0.0.1:<port> --json --log-level error` exited 0 and wrote nothing to stderr. stdout JSON included `pairUrl` and `expiresAt`, and also `credential`, `id`, and `scopes`. `pairUrl` was `http://127.0.0.1:<port>/pair#token=...`. The tile reads `pairUrl` and `expiresAt` only.
- `ldd` on `t3` needs `libstdc++.so.6`, `libgcc_s.so.1`, and libc from the system, and `libatomic.so.1` from `$ORIGIN/lib`.
- The ELF `RUNPATH` is `$ORIGIN/lib`. A symlink at another path still printed `t3 v0.1.15`.

`@opencode/cli@2.4.3` was installed with npm on linux x64. `opencode --version` printed `opencode v2.4.3`. `ldd` on the platform binary shows libc only, and the glibc symbol versions stop at 2.17.

The image was built from this Dockerfile (`linux/amd64`). `smoke-t3.mjs` was run against the unpacked v0.1.15 `t3` binary.
