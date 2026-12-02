#!/bin/sh
# Optional agent CLIs, then the log filter in front of t3 serve.
# Claude Code and the Grok CLI are installed on first start into
# $HOME/.local/bin. A failure is a warning. t3 serve still starts.
# Installer output is discarded so a script cannot print a secret into
# the container log. Pairing lines from t3 serve are removed by serve.mjs.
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

install_cli() {
  name="$1"
  url="$2"
  bin="$3"
  if [ -x "$HOME/.local/bin/$bin" ]; then
    return 0
  fi
  echo "installing ${name}" >&2
  if ! timeout 120 bash -o pipefail -c 'curl -fsSL "$1" | bash >/dev/null 2>&1' -- "$url"; then
    echo "warning: ${name} install failed; t3 serve will continue" >&2
    return 0
  fi
  if [ ! -x "$HOME/.local/bin/$bin" ]; then
    echo "warning: ${name} install did not provide ${bin}; t3 serve will continue" >&2
  fi
}

install_cli "Claude Code" "https://claude.ai/install.sh" "claude"
install_cli "Grok CLI" "https://x.ai/cli/install.sh" "grok"

cd /data/projects
exec node /opt/jonbeckman-t3code/serve.mjs
