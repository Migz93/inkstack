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

## Device integration

The firmware API uses a credential scoped to one Inkstack device. The server
stores a digest of the credential. A board profile advertises named physical
outputs, and each output can be assigned one of the device's screens. Firmware
checks in, receives the current assignments, retrieves their PNGs, and reports
the transfer results. Administrative registration and assignment changes use
the regular signed-in UI.

The first firmware build supports the XIAO EE04 over USB provisioning. See
the [bench setup guide](ee04-setup.md). Further board builds can reuse the
same API with their own GPIO profiles and panel drivers. Panel decoding,
battery measurements, and browser-based flashing remain separate work.

## Future features

- Display presets for resolution, palette, and orientation.
- Screen duplication with source assignments and template settings.
- Skip unchanged image downloads and panel refreshes.
