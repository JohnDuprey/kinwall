# Kinwall

**The family life organizer, on your wall and every phone.** Your whole family, on the same page.

Kinwall keeps the household's moving parts in one calm place: calendars, chores, lists, meals, routines, medications, contacts and memories. A tablet on the wall shows the day at a glance from across the room, every phone carries the same thing, and kids can check off their own chores and routines. It's built with neurodivergent family members in mind, and it's free, open source (AGPL) and self-hosted: your family's data lives on your own server, with no ads and no tracking. Every feature is in this repo.

**[Try the live demo](https://demo.kinwall.family)** (it runs in your browser with a sample family; nothing is saved) or [run it yourself](#run-it-yourself).

[![Download on the App Store](docs/assets/download-on-the-app-store.svg)](https://apps.apple.com/us/app/kinwall/id6825375031)

Kinwall for iPhone and iPad (with the Apple Watch app). [Android: join the closed test](docs/getting-started/apps.md#android-closed-test). The apps connect to your own Kinwall server: see [The Kinwall apps](docs/getting-started/apps.md).

![Board view on a wall-mounted iPad: big clock, weather, today, coming up, chores and a family photo](docs/screenshots/ipad-board.png)

<p align="center">
  <img src="docs/screenshots/phone-board.png" width="30%" alt="Board view on a phone" />
  <img src="docs/screenshots/phone-event.png" width="30%" alt="Event details" />
  <img src="docs/screenshots/phone-chores-dark.png" width="30%" alt="Chores in dark mode" />
</p>

## What's in it

The Board, calendars (Google, Microsoft, iCloud/CalDAV and ICS feeds), chores and rewards, lists, meals and recipes, routines and reminders, medications, contacts, home upkeep, photos and memories, check-ins and more. Use all of it or just a few parts. See [What is Kinwall](docs/getting-started/what-is-kinwall.md) for the full tour.

## Run it yourself

New to running apps at home? [Run Kinwall yourself: the easy guide](docs/getting-started/self-host-quick-start.md) walks you through it.

**Docker** (amd64/arm64):

```bash
docker run -d --name kinwall -p 8080:8080 -v ./data:/data \
  -e PUBLIC_URL=http://<your-server>:8080 ghcr.io/johnduprey/kinwall
```

**Cloudflare Workers** (free tier, HTTPS included), from a clone with Node 24:

```bash
node scripts/setup-cloudflare.mjs
```

**Home Assistant**: install the [add-on](docs/getting-started/home-assistant-add-on.md).

## Documentation

Everything is in the **[documentation](https://docs.kinwall.family)** (also in [`docs/`](docs/README.md)):

- [Getting started](docs/getting-started/what-is-kinwall.md): setup wizard, putting it on the wall, the apps
- [Using Kinwall](docs/using/calendar.md): every feature, page by page
- [Connecting calendars](docs/calendars/google.md) and the [settings reference](docs/settings/general.md)
- [Integrations](docs/integrations/rest-api.md): REST API, webhooks, MCP server, Home Assistant and n8n
- [Your data](docs/your-data/export-import.md): export, backups, privacy and encryption
- [Self-hosting reference](docs/self-hosting/configuration.md): configuration, updating and troubleshooting
- [Contributing](CONTRIBUTING.md): development setup, activity plugins and translations

## Community

Questions, ideas or want to show off your wall? Join the [Kinwall Discord](https://discord.gg/thvf3rySJD).

Kinwall is built by John Duprey with [Claude Code](https://claude.com/claude-code), with UI/UX design decisions by Ashley Duprey. If it's on your wall, [sponsoring on GitHub](https://github.com/sponsors/JohnDuprey) helps keep it free.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE). The bundled typefaces in `web/src/fonts/` are under the SIL Open Font License 1.1; each folder holds its `OFL.txt`. [Credits](docs/contributing/credits.md) lists the open-source projects, typefaces and data sources Kinwall uses.
