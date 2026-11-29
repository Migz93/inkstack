# Inkstack

Inkstack is a self-hosted app for creating images for e-ink displays. Set up
devices and screens, assign reusable sources, and publish a PNG on demand or
on a schedule.

- Hub screens combine an image, weather, and a clock.
- Calendar screens combine iCal feeds in rolling or monthly views.
- Built-in sources include Open-Meteo, OpenWeatherMap, iCal, URL images,
  local photo folders, and system time.
- Screen settings include typography, orientation, and an optional six-colour
  e-ink palette. Each screen has a replaceable image link.
- Device settings include schedule overrides, default fonts, and generation history.
- Pair an EE04 and Spectra 6 panel over USB, then assign a screen and set its wake interval.

## Hub photos

For a Hub screen using a local or network folder source, **Background image → Photo Layout**
defaults to **Smart**. It shows matching photos on their own and pairs two
photos of the same shape when they do not match the screen. Pairs sit side
by side on landscape screens and stack on portrait screens. **Match screen**
selects only photos with the same orientation as the display.

Single photos and pairs use a centred crop to fill their space, including
URL images. In Smart mode, an unmatched photo with no partner fits in full.

Add **Network Folder (SMB)** in Sources to use a share directly from Inkstack.
Enter the server hostname or IPv4 address, share name, username, and password
for a read-only account. Use `DOMAIN\username` for a domain account.
Use **Browse folders** to select a subfolder or use the share root.
**Test connection** checks access and counts supported photos when it can scan the whole tree. Inkstack encrypts
saved SMB passwords, provider API keys, and calendar and image source URLs.
The encryption key is part of the SQLite database backup.
A network folder can use the same rotation and Hub layout options
as a local folder. Photos over 32 MiB are skipped.

## Hub weather

In a Hub screen’s **Weather** settings, choose **Current** for the latest
conditions or **Today** for a compact low–high temperature and conditions
summary. Today uses the weather location’s local date. Open-Meteo supplies a
daily forecast. OpenWeatherMap uses the remaining three-hour forecast samples
for that date, so its range can cover less than a full day. Current mode also
supports humidity and wind details when the provider supplies them.

If a visible Hub source fails, Inkstack publishes any remaining content and
lists the missing source in generation history. When every visible source
fails, it keeps the previous image.

## Run with Docker

```sh
docker compose up --build -d
```

Open Inkstack on port 9305 and create the admin account. Compose gives this
instance its own data volume. See [deployment](docs/deployment.md) for storage,
image links, and local network access.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development container and
[TESTING.md](TESTING.md) for the checks. The [architecture notes](docs/architecture.md)
describe the render pipeline, generation history, and device integration.

See the [EE04 setup guide](docs/ee04-setup.md) for browser flashing and Wi-Fi
defaults, and [custom hardware profiles](docs/custom-hardware.md) for compiling
additional ESP32-S3 board and panel combinations.

The application is licensed under MIT. See [LICENSE](LICENSE) and
[third-party notices](THIRD_PARTY_NOTICES.md).
