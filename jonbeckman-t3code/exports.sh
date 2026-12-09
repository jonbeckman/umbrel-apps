# T3_ADDRESS is the host address Docker publishes for the T3 server.
# The default is this Umbrel's Tailscale IPv4. It is not the pairing
# link's host. Export a different IPv4 before the app starts to move the
# published port. A hostname, a wildcard, or 0.0.0.0 is rejected so the
# port cannot move onto the LAN. Compose also defaults this address when
# this file was not sourced.
export T3_ADDRESS="${T3_ADDRESS:-100.114.244.65}"

# T3_BASE_HOST is the host in on-demand pairing links. The default is this
# Umbrel's MagicDNS name. T3 Code treats a *.ts.net name as a tailnet host
# and rejects plain http to 100.114.244.65. Export a DNS hostname or an
# IPv6 address before the app starts to change the link. This does not
# change which address Docker publishes.
export T3_BASE_HOST="${T3_BASE_HOST:-umbrel.skate-pence.ts.net}"

# T3_BASE_URL is the full origin in on-demand pairing links. The default
# is Tailscale Serve in front of this Umbrel's T3 UI. Export an empty
# value only by setting the container variable itself: this default, and
# the same default in compose, fills an empty host value. info.mjs keeps
# http://$T3_BASE_HOST:3773 when the value it actually receives is empty.
export T3_BASE_URL="${T3_BASE_URL:-https://umbrel.skate-pence.ts.net:8443}"

# mayflower's tailnet address. Compose writes it into the server
# container's /etc/hosts so MagicDNS resolves without Tailscale in that
# network namespace. Not a credential.
export MAYFLOWER_TS_IP="${MAYFLOWER_TS_IP:-100.103.226.18}"

# OpenCode's Splash base URL. The default is mayflower's local model API
# on the tailnet. Export a different value before the app starts to point
# a new install somewhere else. A config file that already exists is kept.
export OPENCODE_SPLASH_BASE_URL="${OPENCODE_SPLASH_BASE_URL:-https://mayflower.skate-pence.ts.net:8000/v1}"
