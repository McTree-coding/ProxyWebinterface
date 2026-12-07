#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Build and run the ProxyWebinterface container with Podman on RHEL 9.
#
# The container controls the squid service of the HOST system, therefore it
# needs access to the host systemd socket and must run with root privileges.
# ---------------------------------------------------------------------------
set -euo pipefail

IMAGE_NAME="${IMAGE_NAME:-localhost/proxywebinterface}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
HOST_PORT="${HOST_PORT:-8443}"
CERT_FILE="${CERT_FILE:-/etc/pki/tls/private/cptvirt-linux50.psi.ch.crt.pem}"
KEY_FILE="${KEY_FILE:-/etc/pki/tls/private/smartproxy01.key}"
USERS_FILE="${USERS_FILE:-$(pwd)/users.conf}"
LOG_DIR_HOST="${LOG_DIR_HOST:-/var/lib/proxywebinterface}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ ! -f "${USERS_FILE}" ]]; then
  echo "ERROR: users file '${USERS_FILE}' not found." >&2
  echo "Create it with one authorized PSI ID per line, e.g.:" >&2
  echo "  sudo mkdir -p /etc/proxywebinterface && sudo tee /etc/proxywebinterface/users.conf <<< 'yourpsiid'" >&2
  exit 1
fi

sudo mkdir -p "${LOG_DIR_HOST}"

podman build -t "${IMAGE_NAME}:${IMAGE_TAG}" "${SCRIPT_DIR}"

podman rm -f proxywebinterface 2>/dev/null || true

exec podman run -d \
  --name proxywebinterface \
  --replace \
  --privileged \
  --restart unless-stopped \
  -p "${HOST_PORT}:8080" \
  -v /run/systemd/private:/run/systemd/private \
  -v /var/log/squid:/var/log/squid:ro \
  -v "${USERS_FILE}:/config/users.conf:ro,Z" \
  -v "${LOG_DIR_HOST}:/data/logs:Z" \
  -v "${CERT_FILE}:/certs/cert.pem:ro,Z" \
  -v "${KEY_FILE}:/certs/key.pem:ro,Z" \
  -e TLS_ENABLED=true \
  "${IMAGE_NAME}:${IMAGE_TAG}"

echo
echo "ProxyWebinterface is running:  https://$(hostname -f):${HOST_PORT}"
echo "Logs:  podman logs -f proxywebinterface"
