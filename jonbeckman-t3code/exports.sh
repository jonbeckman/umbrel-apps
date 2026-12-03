# T3_ADDRESS is the host address Docker publishes for the T3 server.
# The default is this Umbrel's Tailscale address. Export a different value
# before the app starts to move the published port. The setup page uses the
# same value as the pairing link's host. Compose also defaults this address
# when this file was not sourced.
export T3_ADDRESS="${T3_ADDRESS:-100.114.244.65}"

# OpenCode's Splash base URL. The default is mayflower's local model API
# on the tailnet. Export a different value before the app starts to point
# a new install somewhere else. A config file that already exists is kept.
export OPENCODE_SPLASH_BASE_URL="${OPENCODE_SPLASH_BASE_URL:-https://mayflower.skate-pence.ts.net:8000/v1}"
