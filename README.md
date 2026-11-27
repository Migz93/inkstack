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
- [Flash and pair an EE04 from the browser](docs/ee04-setup.md), then have it check in and fetch an assigned PNG.

## Hub photos

For a Hub screen using a folder source, **Background image → Photo Layout**
offers **Single photo**, **Match screen**, and **Pair opposite photos**. Match
screen selects photos with the same orientation as the display. Pair mode
rotates through both orientations and pairs two portraits side by side on a
landscape display or stacks two landscapes on a portrait display. It can also
pair two square photos side by side or stacked to suit a rectangular display.
If a photo has no partner, it is fitted on its own. URL images use the normal
Image Fit setting.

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
describe the render pipeline and planned ESP32 integration.

The application is licensed under MIT. See [LICENSE](LICENSE) and
[third-party notices](THIRD_PARTY_NOTICES.md).
