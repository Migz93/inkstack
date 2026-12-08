# Inkstack

![Inkstack cover](./docs/images/cover.png)

[![GitHub Activity][commits-shield]][commits]
[![License][license-shield]][license]
[![Project Maintainer][maintainer-shield]][user_profile]
[![Buy me a coffee][buymecoffeebadge]][buymecoffee]

Inkstack is a self-hosted app that turns photos, weather and calendars into images for e-paper displays. Each image has a URL you can also use in Home Assistant dashboards or anywhere that can load a linked image.

Build screens from reusable sources, render them on demand or on a schedule, and copy the latest image URL from the web UI.

## What Inkstack Does

- Builds Hub screens with a photo, weather and a clock
- Combines iCal feeds into rolling or monthly Calendar screens
- Shows photos or generated artwork in a Full Frame template with Smart layout
- Mixes original photos, AI remixes and artwork with weighted rotation and calendar overrides
- Generates PNGs sized and rotated for each display
- Publishes the latest image at a replaceable URL
- Pairs supported boards and assigns a screen to each physical output

## Preview

### Inkstack GUI

Manage devices and their screens from the web UI.

![Inkstack device and screen list](./docs/images/inkstack-preview.png)

### Hub Screen

Use the Hub template for a clock, weather and photos.

![Rendered Hub screen](./docs/images/hub-preview.png)

### Calendar Screen

Use the Calendar template for a monthly or rolling view of your events.

![Rendered Calendar screen](./docs/images/calendar-preview.png)

### Hardware Setup

Use the Hardware tab to set up a board and manage its display assignments.

![Inkstack hardware settings](./docs/images/hardware-preview.png)

## Key Features

- Reusable photo sources from local folders, SMB shares and image URLs
- Weather from Open-Meteo or OpenWeatherMap, plus iCal calendar feeds
- Per-screen dimensions, rotation and optional six-colour output
- Manual and scheduled rendering with per-device schedule overrides
- Generation history with retained previews and original PNG downloads
- In-app USB flashing and pairing with prebuilt firmware for bundled and custom ESP32 and ESP32-S3 board profiles

## Supported Hardware

| Board | Display | Setup |
|---|---|---|
| Seeed XIAO ePaper Display Board EE04 | GooDisplay GDEP073E01 7.3-inch Spectra 6 (800 × 480) | [EE04 USB setup](docs/ee04-setup.md) |
| DFRobot FireBeetle 2 ESP32-E | 2 × Waveshare 7.3-inch Spectra 6 (E) (800 × 480 each) | [FireBeetle USB setup](docs/firebeetle-setup.md) |

If you'd like support for another board and screen combination, [open an issue](https://github.com/Migz93/inkstack/issues/new) with the board and display models so we can work through adding it together.

## How It Works

Inkstack runs a few steps for each device:

- **Scheduling** queues enabled devices on the default schedule or their own override
- **Source collection** fetches the assigned photos, weather, calendar events and time data
- **Rendering** uses Chromium to turn each template into a PNG and applies the screen's output settings
- **Publishing** replaces each successful screen's PNG and records the result in History
- **Board refresh** runs when a paired board wakes, checks its screen assignments and fetches the latest images

The [architecture guide](docs/architecture.md) describes the generation pipeline and firmware API.

## Quick Start

### Requirements

- Docker on an AMD64 or ARM64 machine
- Docker Compose if you use the Compose example
- A web browser for setup and sources for the content you want to display
- For USB setup, a supported board and a browser with Web Serial support

### Docker

The examples use the published development image. Once a stable release is
available, use `latest` for the stable channel or `vX.Y.Z` to pin a release.

Create the data directory and give the image's runtime user write access.

```bash
sudo install -d -m 0700 -o 1000 -g 1000 /opt/inkstack
docker run -d \
  --name inkstack \
  --network bridge \
  -p 9305:9305 \
  -v /opt/inkstack:/config \
  --restart unless-stopped \
  ghcr.io/migz93/inkstack:develop
```

Open `http://localhost:9305` and complete setup in the browser.

### Docker Compose

Use the same writable data directory as in the Docker example.

```yaml
services:
  inkstack:
    image: ghcr.io/migz93/inkstack:develop
    container_name: inkstack
    network_mode: bridge
    restart: unless-stopped
    ports:
      - "9305:9305"
    volumes:
      - /opt/inkstack:/config
```

```bash
docker compose up -d
```

To build from the checkout, run `docker compose up --build -d` with the
[repository Compose file](docker-compose.yml), which uses a named volume.

### Configuration

Inkstack is configured through its web UI after first run.

- **Port** — change the left side of `9305:9305` to use a different host port
- **Data directory** — change the left side of `/opt/inkstack:/config` to store the database, PNGs and assets in a different writable directory
- **Timezone** — set the app time zone in Settings, where you can also set the default generation schedule and history retention

### First Setup

1. Open Inkstack and create the admin account.
2. In **Sources**, add the feeds, weather locations or images you want to use.
3. In **Devices**, add a device, open it and select **Screens → Add screen**.
4. Choose a template and screen dimensions, then assign sources in the editor.
5. Select **Generate** and open the preview to view or copy the image link.
6. If you use a supported board, follow its USB setup guide and assign the screen to a physical output.

## Important Limitations

### Image Link Privacy

Anyone with a screen's image URL and network access to Inkstack can retrieve
the latest PNG. Use **Replace image link** to revoke a shared URL. Keep the
app on a trusted network and use HTTPS for the admin UI across untrusted
networks. See [Security](SECURITY.md).

### USB And Board Connectivity

Browser flashing uses Web Serial on a supported browser in a secure context.
The board needs its own reachable Inkstack address. The bundled boards use
local HTTP on a trusted network. See the [deployment guide](docs/deployment.md#network-access).

## Documentation

| Guide | Covers |
|---|---|
| [Screens and Sources](docs/screens-and-sources.md) | Screen setup, schedules, photos, weather and image links |
| [Deployment](docs/deployment.md) | Docker storage, network access, backup and restore |
| [EE04 USB Setup](docs/ee04-setup.md) | Flash & Pair, Wi-Fi, wake intervals and display status |
| [FireBeetle USB Setup](docs/firebeetle-setup.md) | Flash & Pair and dual-panel wiring |
| [Custom Hardware Profiles](docs/custom-hardware.md) | Prebuilt firmware for other board and panel combinations |
| [Documentation Index](docs/README.md) | All guides and technical reference |
| [Contributing](CONTRIBUTING.md) and [Testing](TESTING.md) | Development setup, checks and hardware verification |

## AI Transparency

Inkstack has been developed with AI assistance. Codex has been used for
implementation, documentation, testing and iteration under the maintainer's
direction.

## Credits And Inspiration

Inkstack is licensed under [MIT](LICENSE). The [third-party notices](THIRD_PARTY_NOTICES.md)
credit the libraries used for e-paper panel drivers, PNG decoding and image processing.

[buymecoffee]: https://www.buymeacoffee.com/Migz93
[buymecoffeebadge]: https://img.shields.io/badge/buy%20me%20a%20coffee-donate-yellow.svg?style=for-the-badge
[commits-shield]: https://img.shields.io/github/commit-activity/y/Migz93/inkstack.svg?style=for-the-badge
[commits]: https://github.com/Migz93/inkstack/commits/develop
[license]: LICENSE
[license-shield]: https://img.shields.io/github/license/Migz93/inkstack.svg?style=for-the-badge
[maintainer-shield]: https://img.shields.io/badge/maintainer-Migz93-blue.svg?style=for-the-badge
[user_profile]: https://github.com/Migz93
