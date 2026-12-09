#!/bin/sh
# Validate the published address, write OpenCode's Splash config when
# one is not already on disk, fill absent T3 settings, then run the log
# filter in front of t3 serve. Pairing lines from t3 serve are removed
# by serve.mjs.
set -eu

export HOME="${HOME:-/data}"
export T3CODE_HOME="${T3CODE_HOME:-/data}"
export T3CODE_SERVER_BROWSER_SANDBOX="${T3CODE_SERVER_BROWSER_SANDBOX:-0}"
export PATH="$HOME/.local/bin:$PATH"

cmd="${1:-serve}"
if [ "$cmd" != "serve" ]; then
  echo "usage: jonbeckman-t3code-serve serve" >&2
  exit 64
fi

# T3_ADDRESS is the Docker host bind only. Pairing links use T3_BASE_HOST.
# A hostname here would not be an interface on the host, and 0.0.0.0 would
# publish port 3773 on the LAN.
address="${T3_ADDRESS:-100.114.244.65}"
case "$address" in
  ""|0.0.0.0|::|::0|"[::]"|"*")
    echo "T3_ADDRESS must be a specific address, not a wildcard" >&2
    exit 1
    ;;
esac
if ! printf '%s' "$address" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$'; then
  echo "T3_ADDRESS must be an IPv4 address" >&2
  exit 1
fi

mkdir -p "$HOME/.local/bin" /data/projects

# An existing file is a person's config. Do not replace it.
if [ -n "${OPENCODE_SPLASH_BASE_URL:-}" ] && [ ! -e "$HOME/.config/opencode/opencode.json" ]; then
  if ! node /opt/jonbeckman-t3code/opencode-config.mjs; then
    echo "warning: OpenCode config was not written; t3 serve will continue" >&2
  fi
fi

# Create /data/userdata/settings.json, or fill only keys that are absent.
# false and a custom addProjectBaseDirectory stay. OpenCode is enabled
# only when providerInstances.opencode.enabled is absent. Failure still
# starts t3.
#
# t3 serve writes /data/userdata/environment-id (a random UUID) the first
# time that file is missing, then reads it. The file is on this volume, so
# a container recreate keeps the same environment id. The displayed name
# is T3CODE_ENVIRONMENT_LABEL when settings.environmentName is empty.
if ! node /opt/jonbeckman-t3code/settings.mjs; then
  echo "warning: T3 settings were not seeded; t3 serve will continue" >&2
fi

cd /data/projects
exec node /opt/jonbeckman-t3code/serve.mjs
