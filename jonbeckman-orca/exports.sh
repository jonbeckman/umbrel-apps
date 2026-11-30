# ORCA_ADDRESS is the host address Docker publishes and the address
# printed in the pairing URL. The default is this Umbrel's Tailscale
# address. Export a different value before the app starts to move both.
# Compose also defaults the same address when this file was not sourced.
export ORCA_ADDRESS="${ORCA_ADDRESS:-100.114.244.65}"
