# Architecture

The React admin UI and the Express API share an origin in the runtime image.
SQLite stores devices, screens, source assignments, accounts, and generation
runs. Providers return data for named slots. Chromium renders the selected HTML
template, and Inkstack applies the screen's rotation and palette settings before
replacing the latest PNG.

Generation is serial for each device. The application publishes a screen image
after rendering and optional image processing both succeed. Files are replaced
atomically, so the screen URL keeps serving the previous image if a run fails.
The run history tracks generation results and links to retained PNG snapshots.

## Planned device integration

- Pair compatible ESP32 boards and let them fetch screen assignments on wake.
- Receive battery, signal, boot, firmware, and per-panel refresh status directly.
- Test PNG decoding on hardware before adding a BMP delivery option.
- Add a USB flashing and pairing flow and a setup path for plain HTTP deployments.

## Future features

- Display presets for resolution, palette, and orientation.
- Screen duplication with source assignments and template settings.
- Skip unchanged image downloads and panel refreshes.
