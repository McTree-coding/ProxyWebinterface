# ---------------------------------------------------------------------------
# Smartconnect Proxy Interface - Podman container image for RHEL 9
#
# Build:  podman build -t proxywebinterface:latest .
# Run:    ./podman-run.sh   (or see README.md)
# ---------------------------------------------------------------------------
FROM registry.access.redhat.com/ubi9/ubi:latest

ARG NODE_VERSION=20

LABEL org.opencontainers.image.title="ProxyWebinterface" \
      org.opencontainers.image.description="Web interface to start and stop a Squid proxy" \
      io.k8s.description="Web interface to start and stop a Squid proxy" \
      io.k8s.display-name="ProxyWebinterface"

# Node.js from the RHEL 9 AppStream plus build tools for the native PAM module
RUN dnf -y module enable nodejs:${NODE_VERSION} && \
    dnf -y install nodejs gcc-c++ make python3 pam-devel && \
    dnf clean all

WORKDIR /opt/proxywebinterface

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY app.js passport-config.js ./
COPY views ./views
COPY public ./public

# Defaults for running inside a container:
#  - the container controls the HOST systemd service through the mounted
#    /run/systemd/private socket, so no "sudo" prefix is needed
#  - config and secrets are expected to be mounted read-only
ENV NODE_ENV=production \
    PORT=8080 \
    TLS_ENABLED=false \
    TLS_CERT_PATH=/certs/cert.pem \
    TLS_KEY_PATH=/certs/key.pem \
    SYSTEMCTL_COMMAND=systemctl \
    SQUID_SERVICE=squid \
    USERS_FILE=/config/users.conf \
    LOG_DIR=/data/logs \
    SQUID_ACCESS_LOG=/var/log/squid/access.log

RUN mkdir -p /config /certs /data/logs
VOLUME ["/config", "/certs", "/data/logs"]

EXPOSE 8080

USER 0

CMD ["node", "app.js"]
