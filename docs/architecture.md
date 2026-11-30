# Architecture

The React admin UI and the Express API share an origin in the runtime image.
SQLite stores devices, screens, source assignments, accounts, and generation
runs. Providers return data for named slots. Chromium renders the selected HTML
template, and Inkstack applies the screen's rotation and palette settings before
replacing the latest PNG.

Generation is serial for each device. The application publishes a screen image
after rendering and optional image processing both succeed. Files are replaced
atomically. A failed render keeps that screen's previous PNG. A device
run can still publish its other screens when one fails.

## Scheduling

The scheduler runs enabled devices on the global cron or their per-device
override using the app time zone. Optional startup generation runs all enabled
devices. Manual generation and scheduled generation use the same per-device
queue.

## Generation History

The run history tracks generation results and retains the generated PNGs.
Each new archive records the output rotation for its images. History uses
that setting to orient the preview, and **Open original PNG** opens the retained
output file. Older archives without a recorded orientation display as stored.

After generation, Inkstack prunes archive directories that exceed the
age or count limits configured in Settings. The defaults are 30 days
and 100 archives per device. Database run records remain visible after
their archived images expire.

## Template Editor Layout

Templates can add an optional `editorSections` array to their manifest.
Sections appear in the listed order. Each section has an `id`, a `label`,
and optional `slots` and `settings` arrays of IDs from the same manifest.
Source controls appear before settings within a section. Set `collapsible`
to `true` to start the section closed. One collapsible section can be open at
a time. Its header summarizes assigned sources and visible settings marked
`summarize: true`. The optional `icon` accepts `image`, `clock`, `weather`,
`layout`, `calendar`, or `events`. Unlisted controls use the
default layout, which puts sources first and organizes settings by `group`.

Use `fullWidth: true` for a setting that should occupy its own row in a section.

A setting can specify `showWhen` conditions. All conditions must match:

- `{ "slotId": "clock" }` matches when the slot has an enabled source.
- `{ "slotId": "image", "providerId": "folder_source" }` matches an enabled
  source from that provider assigned to the slot.
- `{ "settingId": "showTime", "equals": true }` matches the draft value or
  its manifest default. `equals` accepts a boolean, string, or number.

These rules control visibility in the editor. Hiding a setting preserves its
value. Existing templates can omit this metadata.

## Device Integration

The firmware API uses a credential scoped to one Inkstack device. The server
stores a digest of the credential. A board profile advertises named physical
outputs, and each output can be assigned one of the device's screens. Firmware
checks in, receives the current assignments, retrieves their PNGs, and reports
the transfer results. Administrative registration and assignment changes use
the regular signed-in UI.

The bundled [EE04](ee04-setup.md) and [dual-panel FireBeetle](firebeetle-setup.md)
firmware supports browser USB flashing and provisioning. The board fetches
the current PNG for each output, updates the panels, reports the results and
sleeps until its next configured wake. The optional [hardware
builder](custom-hardware.md) compiles additional profiles against the same firmware.
