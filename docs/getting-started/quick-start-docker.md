# Quick start (Docker)

> New to this? Start with [the easy guide](self-host-quick-start.md).

The image is `ghcr.io/johnduprey/kinwall`, built for `linux/amd64` and `linux/arm64`, so it runs on a Raspberry Pi, a NAS or any VPS.

```bash
docker run -d --name kinwall -p 8080:8080 -v ./data:/data \
  -e PUBLIC_URL=http://<your-server>:8080 ghcr.io/johnduprey/kinwall
docker logs kinwall   # prints the 6-digit setup code
```

Open `http://<your-server>:8080` and enter the setup code from the log. The [setup wizard](setup-wizard.md) handles the rest.

## What's in `/data`

| File | What it is |
|---|---|
| `kinwall.sqlite` | The whole database. |
| `encryption.key` | Generated on first boot (mode 0600) if you didn't set `ENCRYPTION_KEY`. It encrypts calendar logins, webhook secrets, push keys and health data (health entries, medications, check-ins and journals). |

**Back up both files.** Lose the key and every health entry, medication, check-in and journal is unreadable for good, and every calendar account has to be reconnected. See [Backups](../your-data/backups.md).

## The setup code

While the instance is unclaimed, the server generates a new 6-digit setup code on every start and prints it to the log. Setting `ADMIN_API_KEY` gives you a permanent admin key that also works as the setup code. Claim attempts are limited to 10 per hour.

## HTTPS

Google sign-in only accepts HTTPS or `localhost` redirect URIs, and passkeys also need a secure origin. On a LAN you can:

* put Kinwall behind a reverse proxy with a real certificate, or
* use Cloudflare Tunnel or Tailscale instead of port forwarding, or
* finish Google sign-in from `http://localhost:8080` on the server itself.

With a reverse proxy or Cloudflare Tunnel in front, set `TRUST_PROXY=1` (and publish the port only to the proxy, e.g. `127.0.0.1:8080:8080`) so the sign-in attempt limits count each visitor separately instead of lumping everyone behind the proxy together. Don't set it if the port is reachable directly. See [Configuration](../self-hosting/configuration.md).

## Next

* [Docker Compose](../self-hosting/docker-compose.md) for a compose file with a healthcheck.
* [Configuration](../self-hosting/configuration.md) for every environment variable.
* [Updating](../self-hosting/updating.md).
