# Headless Orca server. The official linux-x64 archive is verified and
# unpacked at build time. debian:12-slim is the official image, amd64
# manifest digest. Renovate may bump that digest. The Orca version and
# checksum are pinned here; the Images workflow pins this image's own digest.
FROM debian:12-slim@sha256:311f7a192fd9a92b165a86b32fa3aae9005b11849bfb1db2d4fd784559ee464f

ENV DEBIAN_FRONTEND=noninteractive

# docker.io is the client. The container does not start dockerd. Compose
# mounts the host socket at /var/run/docker.sock, which this client uses.
# policy-rc.d stops the package from starting a daemon during the build.
RUN printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d \
 && chmod 0755 /usr/sbin/policy-rc.d \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git docker.io \
 && rm -rf /var/lib/apt/lists/* \
 && rm /usr/sbin/policy-rc.d \
 && command -v git \
 && command -v curl \
 && command -v docker

# Checksum from the v1.4.284 release file orca-server-sha256sums.txt.
# The archive root is orca-server-1.4.284-linux-x64/. strip-components
# leaves bin/orca-ide at the path the entrypoint copies to /opt.
ARG ORCA_VERSION=1.4.284
ARG ORCA_SHA256=ed9885a892e59f373a0d192e982d1d56b60b9e776133d5c20bdcad9a744c11fa
RUN curl -fsSL -o /tmp/orca-server.tar.gz \
      "https://github.com/stablyai/orca/releases/download/v${ORCA_VERSION}/orca-server-linux-x64.tar.gz" \
 && echo "${ORCA_SHA256}  /tmp/orca-server.tar.gz" | sha256sum -c - \
 && mkdir -p /usr/lib/jonbeckman-orca-server \
 && tar -xzf /tmp/orca-server.tar.gz -C /usr/lib/jonbeckman-orca-server --strip-components=1 \
 && rm /tmp/orca-server.tar.gz \
 && test -x /usr/lib/jonbeckman-orca-server/bin/orca-ide \
 && grep -qx "orca ${ORCA_VERSION}" /usr/lib/jonbeckman-orca-server/VERSION \
 && nodebin=$(echo /usr/lib/jonbeckman-orca-server/runtimes/node-*/bin/node) \
 && test -x "$nodebin" \
 && ln -sf "$nodebin" /usr/local/bin/node \
 && node --version

COPY entrypoint.sh /usr/local/bin/jonbeckman-orca-serve
COPY info.mjs info.html /opt/jonbeckman-orca/
RUN chmod 0755 /usr/local/bin/jonbeckman-orca-serve \
 && chmod 0644 /opt/jonbeckman-orca/info.mjs /opt/jonbeckman-orca/info.html

ENV ORCA_TELEMETRY_DISABLED=1 \
    HOME=/root \
    ORCA_ADDRESS=100.114.244.65

# debian's CMD is bash. Setting CMD here keeps that from being passed
# through to the entrypoint.
ENTRYPOINT ["/usr/local/bin/jonbeckman-orca-serve"]
CMD ["serve"]
