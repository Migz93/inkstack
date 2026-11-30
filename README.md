# Inkstack

Inkstack is a self-hosted app for generating PNGs for e-ink displays. Build
screens from reusable sources, render them on demand or on a schedule, and
share the latest image with a display or another client.

## What Inkstack Does

- **Hub** combines photos, weather and a clock. Photo sources include local
  folders, SMB shares and image URLs.
- **Calendar** combines iCal feeds in rolling or monthly views.
- Each screen has its own dimensions, display rotation, optional six-colour
  output and replaceable PNG link.
- Flash and pair a Seeed EE04 with a GooDisplay panel or a FireBeetle 2 ESP32-E
  with two Spectra 6 panels. Assign a screen to each output, set the wake
  schedule and see whether it refreshed.

## Quick Start

From the repository checkout, with Docker and Compose installed, run:

```sh
docker compose up --build -d
```

Open port 9305 on the Docker host and create the admin account. Compose stores
Inkstack data in a named volume.

1. Open **Sources → Add Source** to add the feeds, weather locations or
   images you want to use.
2. In **Devices**, select **Add device**. Open the device and select **Screens →
   Add screen**. Pick a template and dimensions, then assign sources and
   adjust the output in the screen editor.
3. Select **Generate** on the screen card. Open its preview to view or copy the
   image link. For a supported board, follow its USB setup guide to pair it
   and assign the screen.

## Documentation

| Guide | Covers |
|---|---|
| [Screens and Sources](docs/screens-and-sources.md) | Screen setup, schedules, photos, weather and image links |
| [Deployment](docs/deployment.md) | Docker storage, network access, backup and restore |
| [EE04 USB Setup](docs/ee04-setup.md) | Flash & Pair, Wi-Fi, wake intervals and display status |
| [FireBeetle USB Setup](docs/firebeetle-setup.md) | Flash & Pair and dual-panel wiring |
| [Custom Hardware Profiles](docs/custom-hardware.md) | Installing prebuilt firmware for other ESP32 and ESP32-S3 board and panel combinations |
| [Documentation Index](docs/README.md) | All guides and technical reference |
| [Contributing](CONTRIBUTING.md) and [Testing](TESTING.md) | Development setup, checks and hardware verification |

Inkstack is licensed under [MIT](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md)
for bundled firmware libraries and image processing credits.
