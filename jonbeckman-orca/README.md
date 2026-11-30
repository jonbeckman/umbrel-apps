# Orca

Headless [Orca](https://orca.dev) server for this Umbrel. The archive is `orca-server-linux-x64.tar.gz` from [v1.4.284](https://github.com/stablyai/orca/releases/tag/v1.4.284) (MIT, Lovecast Inc.). The image is `ghcr.io/jonbeckman/orca`, built from `server/Dockerfile`. Until the Images workflow on `master` pins it, compose names the tag `0.1.0` with a `pinned-by-ci` comment.

Orca has no web UI. Desktop and mobile clients pair to a websocket. The Umbrel tile is port **3505**, an info page behind the Umbrel login. The websocket is port **6768**, published only as `100.114.244.65:6768:6768`.

## Pair

The container name is `jonbeckman-orca_server_1`. Umbrel would assign that name anyway (`<app-id>_<service>_1`). It is set in compose so a hand-run compose uses the same name. It does not collide with a container named `orca-server`.

Stop the hand-made `orca-server` container before starting this app. Both bind `100.114.244.65:6768`.

Each start prints a new pairing URL and retires the unused one. `orca serve --supervise` replaces that line when stdout is not a terminal (`Pairing URL: hidden because this supervised server is not writing to a terminal`). Compose sets `tty: true` and `stdin_open: true` so the URL is in the log. Checked against the v1.4.284 `orca-ide` binary: without a TTY the line is the hidden message; with a TTY the line is `Pairing URL: orca://pair?...` and the advertised endpoint is `ws://100.114.244.65:<port>`.

```
sudo docker logs jonbeckman-orca_server_1 2>&1 | grep -i pair
```

In the Orca desktop app: **Settings → Remote Orca Servers → Add Server**. Paste the URL. Treat it like a password.

On the phone, keep the phone on the same tailnet. The desktop app's Add Server path is the one this page documents. A later link, without restarting, is `orca-ide pair` inside the container.

## Agent logins

A remote client does not show Add account for a headless server. Add the login in this container:

```
sudo docker exec -it jonbeckman-orca_server_1 /opt/orca-server/bin/orca-ide account add --agent claude
```

Codex is the same command with `--agent codex`. Upstream documents both in [Remote Orca Servers](https://orca.dev/docs/remote-servers). Run them here, not on the laptop.

## Address

`ORCA_ADDRESS` is the host address Docker publishes and the `--pairing-address` the server advertises. The default is `100.114.244.65`.

`exports.sh` exports `ORCA_ADDRESS` when it is unset. Umbrel sources that file before compose (`source_app` in `legacy-compat/app-script`). Compose writes the same default again:

```yaml
ports:
  - "${ORCA_ADDRESS:-100.114.244.65}:6768:6768"
```

Set `ORCA_ADDRESS` in the environment that starts the app to move both. A value saved only as a container environment variable changes the advertised address and leaves the published port on the previous address. Those two have to match.

The process does not pass `--bind`. Inside the container, `100.114.244.65` is not a local interface; Docker publishes the container's port 6768 onto that address on the host. The server log reports a bound endpoint of `ws://0.0.0.0:6768`. That is the container namespace. The host publish is the Tailscale address only.

The service is on the compose network `orca_private`, not on `umbrel_main_network`. Another app cannot open `jonbeckman-orca_server_1:6768`. The info container stays on the Umbrel network so the tile proxy can reach port 3505. 3505 is not published on the host.

`--allow-public` is not set. v1.4.284 logs `public addresses are refused` for this command. The startup line also says anything that can reach the port can attempt pairing. Reaching it requires the Tailscale address.

## Host access

The server container runs as root. Compose mounts:

- `/var/run/docker.sock` at `/var/run/docker.sock` (`docker.io` in the image is the client; the image does not start dockerd)
- `/home/umbrel` at `/host/umbrel`
- `${APP_DATA_DIR}/data/root` at `/root` (`HOME`). A local start wrote the profile under `/root/.config/orca`.
- `${APP_DATA_DIR}/data/opt` at `/opt`

A process in this container can control the host Docker daemon and the files under `/home/umbrel`. That is intentional. The info page says so.

`/opt` is a volume, so the tree baked at `/usr/lib/jonbeckman-orca-server` would be hidden. The entrypoint copies that tree to `/opt/orca-server` when `/opt/orca-server/.jonbeckman-baked-version` is missing or differs, then runs:

```
/opt/orca-server/bin/orca-ide serve --port 6768 --pairing-address "$ORCA_ADDRESS" --supervise
```

The archive checksum is `ed9885a892e59f373a0d192e982d1d56b60b9e776133d5c20bdcad9a744c11fa` (`orca-server-sha256sums.txt` on the v1.4.284 release). The archive root is `orca-server-1.4.284-linux-x64/`. `VERSION` contains the line `orca 1.4.284`.

`ORCA_TELEMETRY_DISABLED=1`. Memory is `2g`, and `memswap_limit` is `2g` so the cap is not doubled by swap. Restart is `unless-stopped`.

The image tag moves to a digest on the first green Images run on `master`. That commit also bumps this app's version. Until then, Umbrel would pull `ghcr.io/jonbeckman/orca:0.1.0`, which does not exist until that push. Install after the pin commit.
