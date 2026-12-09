# T3 Code server. The official linux-x64 archive is verified and unpacked
# at build time. debian:12-slim is the official image, amd64 manifest
# digest. Renovate may bump that digest. The T3 version and checksum are
# pinned here; the Images workflow pins this image's own digest.
#
# Node is the official 22.22.0 image, copied in. Debian 12's nodejs package
# is 18, and T3's managed providers need 22.13 or newer. OpenCode 2 is
# @opencode/cli, pinned to 2.4.3. OpenCode 1 is not installed.
FROM node:22.22.0-bookworm-slim@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94 AS node

FROM debian:12-slim@sha256:311f7a192fd9a92b165a86b32fa3aae9005b11849bfb1db2d4fd784559ee464f

ENV DEBIAN_FRONTEND=noninteractive

# libstdc++6 and libgcc-s1 are the host libraries the t3 ELF needs.
# libatomic is shipped in the archive (RUNPATH $ORIGIN/lib) and is not
# installed from apt. gh is not in bookworm, so it comes from GitHub's
# apt repository.
RUN printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d \
 && chmod 0755 /usr/sbin/policy-rc.d \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl tar gzip git openssh-client \
      libstdc++6 libgcc-s1 \
 && install -d -m 0755 /etc/apt/keyrings \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
 && chmod 0644 /etc/apt/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/* \
 && rm /usr/sbin/policy-rc.d \
 && command -v git \
 && command -v curl \
 && command -v ssh \
 && command -v gh \
 && command -v tar

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && node --version | grep -qx 'v22.22.0'

# T3 Code's provider doc: OpenCode 2 is @opencode/cli and needs 2.0.18 or
# newer. 2.4.3 is the release this Umbrel's mayflower host runs. The
# package's linux-x64 binary prints "opencode v2.4.3".
ARG OPENCODE_VERSION=2.4.3
RUN npm install -g "@opencode/cli@${OPENCODE_VERSION}" \
 && opencode --version | grep -qx "opencode v${OPENCODE_VERSION}" \
 && command -v opencode

# Checksum of t3-0.1.15-linux-x64.tar.gz from the v0.1.15 release.
# The archive root is t3-0.1.13-linux-x64/. strip-components leaves t3
# next to client/, lib/, and node_modules/. The binary loads
# libatomic from $ORIGIN/lib and serves the web UI from client/.
ARG T3_VERSION=0.1.15
ARG T3_SHA256=ea80913cdfb6c823614cac110dc86b32dc7a9fb3369cedacea029ef08414e7a4
RUN curl -fsSL -o /tmp/t3.tar.gz \
      "https://github.com/pingdotgg/t3code/releases/download/v${T3_VERSION}/t3-${T3_VERSION}-linux-x64.tar.gz" \
 && echo "${T3_SHA256}  /tmp/t3.tar.gz" | sha256sum -c - \
 && mkdir -p /usr/lib/jonbeckman-t3code \
 && tar -xzf /tmp/t3.tar.gz -C /usr/lib/jonbeckman-t3code --strip-components=1 \
 && rm /tmp/t3.tar.gz \
 && chmod -R a+rX /usr/lib/jonbeckman-t3code \
 && test -x /usr/lib/jonbeckman-t3code/t3 \
 && test -f /usr/lib/jonbeckman-t3code/client/index.html \
 && test -f /usr/lib/jonbeckman-t3code/lib/libatomic.so.1 \
 && ln -sf /usr/lib/jonbeckman-t3code/t3 /usr/local/bin/t3 \
 && t3 --version | grep -qx "t3 v${T3_VERSION}"

COPY entrypoint.sh /usr/local/bin/jonbeckman-t3code-serve
COPY serve.mjs info.mjs proxy.mjs opencode-config.mjs settings.mjs info.html page.js /opt/jonbeckman-t3code/
RUN chmod 0755 /usr/local/bin/jonbeckman-t3code-serve \
 && chmod 0644 /opt/jonbeckman-t3code/serve.mjs /opt/jonbeckman-t3code/info.mjs \
      /opt/jonbeckman-t3code/proxy.mjs \
      /opt/jonbeckman-t3code/opencode-config.mjs /opt/jonbeckman-t3code/settings.mjs \
      /opt/jonbeckman-t3code/info.html /opt/jonbeckman-t3code/page.js \
 && groupadd --gid 1000 t3 \
 && useradd --uid 1000 --gid 1000 --home-dir /data --no-create-home --shell /bin/bash t3 \
 && mkdir -p /data/projects /data/.local/bin \
 && chown -R 1000:1000 /data

ENV HOME=/data \
    T3CODE_HOME=/data \
    T3CODE_SERVER_BROWSER_SANDBOX=0 \
    T3_ADDRESS=100.114.244.65 \
    T3_BASE_HOST=umbrel.skate-pence.ts.net \
    T3_BASE_URL=https://umbrel.skate-pence.ts.net:8443 \
    T3CODE_ENVIRONMENT_LABEL=umbrel \
    PATH=/data/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

USER 1000

# debian's CMD is bash. Setting CMD here keeps that from being passed
# through to the entrypoint.
ENTRYPOINT ["/usr/local/bin/jonbeckman-t3code-serve"]
CMD ["serve"]
