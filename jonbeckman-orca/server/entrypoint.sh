#!/bin/sh
# Copy the baked Orca tree onto the persisted /opt volume, then exec serve.
# /opt is a volume, so the image's copy of the tree would be hidden there.
# The tree at /usr/lib stays in the image and is the version this tag built.
set -eu

if [ "${1:-}" != "serve" ]; then
  echo "usage: jonbeckman-orca-serve serve" >&2
  exit 64
fi

baked=/usr/lib/jonbeckman-orca-server
dest=/opt/orca-server
marker=$dest/.jonbeckman-baked-version
want=$(cat "$baked/VERSION")

if [ ! -f "$marker" ] || [ "$(cat "$marker")" != "$want" ]; then
  mkdir -p "$dest"
  cp -a "$baked"/. "$dest"/
  printf '%s\n' "$want" > "$marker"
fi

address=${ORCA_ADDRESS:-100.114.244.65}
case "$address" in
  ""|0.0.0.0|::|::0|"[::]"|"*")
    echo "ORCA_ADDRESS must be a specific address, not a wildcard" >&2
    exit 1
    ;;
esac
if ! printf '%s' "$address" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$'; then
  echo "ORCA_ADDRESS must be an IPv4 address" >&2
  exit 1
fi

# --pairing-address is the address clients dial. It is not the listen
# address. Inside this container the Tailscale address is not a local
# interface, so the process keeps the default listen address and Docker
# publishes port 6768 only on ORCA_ADDRESS. No --allow-public.
exec "$dest/bin/orca-ide" serve \
  --port 6768 \
  --pairing-address "$address" \
  --supervise
