# T3 Code server. The official linux-x64 archive is verified and unpacked
# at build time. debian:12-slim is the official image, amd64 manifest
# digest. Renovate may bump that digest. The T3 version and checksum are
# pinned here; the Images workflow pins this image's own digest.
#
# Claude Code is not installed in this image. Its license is not the MIT
# license of T3 Code. The entrypoint installs it on first start, into the
# persisted home, and continues if that install fails.
FROM debian:12-slim@sha256:311f7a192fd9a92b165a86b32fa3aae9005b11849bfb1db2d4fd784559ee464f

ENV DEBIAN_FRONTEND=noninteractive

# libstdc++6 and libgcc-s1 are the host libraries the t3 ELF needs.
# libatomic is shipped in the archive (RUNPATH $ORIGIN/lib) and is not
# installed from apt. nodejs is for the setup page and the log filter.
# gh is not in bookworm, so it comes from GitHub's apt repository.
RUN printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d \
 && chmod 0755 /usr/sbin/policy-rc.d \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl tar gzip git openssh-client \
      libstdc++6 libgcc-s1 nodejs \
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
 && command -v node \
 && command -v tar \
 && command -v bash \
 && command -v timeout

# Checksum of t3-0.1.13-linux-x64.tar.gz from the v0.1.13 release.
# The archive root is t3-0.1.13-linux-x64/. strip-components leaves t3
# next to client/, lib/, and node_modules/. The binary loads
# libatomic from $ORIGIN/lib and serves the web UI from client/.
ARG T3_VERSION=0.1.13
ARG T3_SHA256=64e0f8446d3f618b157d4e5a0a6808ab3c8bf1a1b3e44eab3100e554be05e5d7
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
COPY serve.mjs info.mjs info.html page.js /opt/jonbeckman-t3code/
RUN chmod 0755 /usr/local/bin/jonbeckman-t3code-serve \
 && chmod 0644 /opt/jonbeckman-t3code/serve.mjs /opt/jonbeckman-t3code/info.mjs \
      /opt/jonbeckman-t3code/info.html /opt/jonbeckman-t3code/page.js \
 && groupadd --gid 1000 t3 \
 && useradd --uid 1000 --gid 1000 --home-dir /data --no-create-home --shell /bin/bash t3 \
 && mkdir -p /data/projects /data/.local/bin \
 && chown -R 1000:1000 /data

ENV HOME=/data \
    T3CODE_HOME=/data \
    T3CODE_SERVER_BROWSER_SANDBOX=0 \
    T3_ADDRESS=100.114.244.65 \
    PATH=/data/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

USER 1000

# debian's CMD is bash. Setting CMD here keeps that from being passed
# through to the entrypoint.
ENTRYPOINT ["/usr/local/bin/jonbeckman-t3code-serve"]
CMD ["serve"]
