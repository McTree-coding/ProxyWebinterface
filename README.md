# ProxyWebinterface

Web interface that starts and stops a **Squid proxy** via `systemctl`, shows how
long it is running and displays the proxy and interface logs.

![Node](https://img.shields.io/badge/Node.js-20-green) ![Platform](https://img.shields.io/badge/Platform-RHEL%209-red) ![Runtime](https://img.shields.io/badge/Runtime-Podman-purple)

---

## Features

- PAM based login (PSI ID + password) restricted to the IDs in `users.conf`
- Start / stop the Squid service with a single click
- Timed mode: keep the proxy open for N minutes (quick picks for 15/30/60/120 min)
- Live countdown and status LED
- Proxy access log and interface log viewer
- Runs as a **Podman** container on **RHEL 9** (including Quadlet/systemd integration)

## Project layout

```
├── app.js                            # Express server (refactored, env-configurable)
├── passport-config.js                # PAM based authentication
├── views/                            # EJS templates (login, dashboard)
├── public/style.css                  # Modern dark theme
├── Containerfile                     # Podman/Buildah image definition (UBI 9)
├── podman-run.sh                     # Build + run helper script
├── deploy/proxywebinterface.container # Quadlet unit for systemd
└── users.conf                        # Authorized users (not in git, create it)
```

## Configuration

All settings can be changed via environment variables:

| Variable             | Default                                                    | Description                                  |
| -------------------- | ---------------------------------------------------------- | -------------------------------------------- |
| `PORT`               | `443` (host) / `8080` (container)                          | HTTP(S) listen port                          |
| `TLS_ENABLED`        | `true` (host) / `false` (container)                        | Serve via HTTPS                              |
| `TLS_CERT_PATH`      | PSI host certificate / `/certs/cert.pem`                   | TLS certificate                              |
| `TLS_KEY_PATH`       | PSI host key / `/certs/key.pem`                            | TLS private key                              |
| `USERS_FILE`         | `users.conf` / `/config/users.conf`                        | Authorized users, one ID per line            |
| `LOG_DIR`            | app directory / `/data/logs`                               | Where `app.log`/`error.log` are written      |
| `SQUID_ACCESS_LOG`   | `/var/log/squid/access.log`                                | Squid access log shown in the UI             |
| `SQUID_SERVICE`      | `squid`                                                    | systemd unit name                            |
| `SYSTEMCTL_COMMAND`  | `sudo systemctl` (host) / `systemctl` (container)          | How the service is controlled                |
| `SESSION_SECRET`     | random per start                                           | Session signing secret                       |

---

## Running on RHEL 9 with Podman

The interface controls the **host** Squid service from inside the container.
Therefore the container needs the host systemd socket and runs privileged.

### Quick start (helper script)

```bash
# 1. Create the list of authorized users (one PSI ID per line)
sudo mkdir -p /etc/proxywebinterface
echo 'yourpsiid' | sudo tee /etc/proxywebinterface/users.conf

# 2. Build the image and start the container
sudo ./podman-run.sh

# -> https://<host>:8443
```

Customize paths via environment variables, e.g.:

```bash
sudo HOST_PORT=9443 \
     USERS_FILE=/etc/proxywebinterface/users.conf \
     CERT_FILE=/etc/pki/tls/private/mycert.pem \
     KEY_FILE=/etc/pki/tls/private/mykey.pem \
     ./podman-run.sh
```

### Manual steps

```bash
podman build -t localhost/proxywebinterface:latest .

podman run -d --name proxywebinterface \
  --privileged \
  --restart unless-stopped \
  -p 8443:8080 \
  -v /run/systemd/private:/run/systemd/private \
  -v /var/log/squid:/var/log/squid:ro \
  -v /etc/proxywebinterface/users.conf:/config/users.conf:ro,Z \
  -v /var/lib/proxywebinterface:/data/logs:Z \
  -v /etc/pki/tls/private/cptvirt-linux50.psi.ch.crt.pem:/certs/cert.pem:ro,Z \
  -v /etc/pki/tls/private/smartproxy01.key:/certs/key.pem:ro,Z \
  -e TLS_ENABLED=true \
  localhost/proxywebinterface:latest
```

### systemd integration (Quadlet, RHEL 9.4+)

```bash
sudo cp deploy/proxywebinterface.container /etc/containers/systemd/
sudo systemctl daemon-reload
sudo systemctl enable --now proxywebinterface.service
```

The unit builds/keeps the container automatically and restarts it on failure.
Logs: `journalctl -u proxywebinterface.service` or `podman logs -f proxywebinterface`.

### SELinux

All host mounts in the examples already use `:Z`/`:ro` labels where required.
If you mount additional files, label them with:

```bash
sudo semanage fcontext -a -t container_file_t '/etc/proxywebinterface(/.*)?'
sudo restorecon -Rv /etc/proxywebinterface
```

---

## Development (without container)

```bash
npm install
TLS_ENABLED=false PORT=3000 SYSTEMCTL_COMMAND=systemctl npm start
```

Create a local `users.conf` with one test user per line; the user must exist as
a system account for PAM authentication to succeed.

> **Note:** PAM authentication inside the container validates against the
> accounts visible **in the container**. The default setup therefore relies on
> the host socket/systemd for service control, while user accounts come from
> the container's own `/etc/passwd`/`/etc/shadow`. If you need host accounts,
> mount them read-only:
> `-v /etc/passwd:/etc/passwd:ro -v /etc/shadow:/etc/shadow:ro`

## Security notes

- `cert.pem` / `key.pem` are **committed to this repository**. They should be
  removed and rotated, and real certificates should only be mounted at runtime
  (the `.gitignore` already excludes `*.pem` for the future).
- Set `SESSION_SECRET` in production so sessions survive container restarts and
  are not signed with a random per-start secret.
