# Inkstack Architecture Overview

## What Inkstack Is

The React admin UI and Express API share an origin in the runtime image.
Inkstack renders PNGs from reusable sources and HTML templates and publishes
them for browsers and paired e-paper boards.

## Core Model

| Record | Role |
|---|---|
| Device | Groups screens, owns the generation schedule and can be paired with a board |
| Screen | Selects a template, dimensions, rendering options and image-link token |
| Source | Reusable provider configuration assigned to a named template slot |
| Physical output | A board connector with a profile and optional screen assignment |
| Run | Records a render outcome and links to retained images when available |

## Deployment Model

| Directory | Contents |
|---|---|
| `src/` | Express API, SQLite repositories, generation, rendering, scheduler, sources and templates |
| `ui/` | React and Vite admin UI and browser USB tooling |
| `migrations/` | Ordered SQLite schema migrations |
| `firmware/` | Board sketches, profile drivers and build scripts |
| `tests/` | Application, browser simulation and hardware-related tests |
| `.devcontainer/` | Disposable development image, launcher and launcher tests |
| `.github/` | CI, image publishing, firmware builds and dependency updates |
| `docs/` | Operational and technical guides |

See [Deployment](deployment.md) for the runtime image and `/config` storage.

## Database Migrations

[Database initialisation](../src/db/db.ts) applies ordered SQL files from
`migrations/` and records applied IDs in `schema_migrations`. Review storage
changes with existing data in mind and follow
[backup and restore](deployment.md#backup-and-restore) before an upgrade
that changes persistently stored data.

## Auth And Setup

First run creates a local admin account. Express stores sessions in SQLite
and protects administrative APIs with the signed-in session. Changing the
password refreshes the current session and signs out other sessions for that
account. Screen image URLs and board check-ins use separate credentials. See
[Security](../SECURITY.md) for the network and sharing assumptions.

## Major Subsystems

### Plugins

Custom providers and templates need their own IDs. Inkstack retains the
bundled plugin when a custom plugin uses the same ID and logs the duplicate.

### Generation

Providers return data for named slots. Chromium renders the selected template
and Inkstack applies the screen's rotation and e-paper palette settings.
A device run can publish its successful screens when another screen fails.
If Chromium disconnects, the next render starts a replacement browser.

### AI image sources

AI Artwork and AI Photo Remix reference a connection. Image Rotation references
image sources and can use a calendar event to override the weighted choice.
Settings validation checks source categories and prevents cycles. A source can
receive a screen's photo selection request as it resolves other sources.

A background scheduler prepares only sources reachable from screens on enabled
devices with an enabled template. It uses the rotation's period when choosing a
child and stores AI request attempts, cached PNGs and per-connection usage in
SQLite. An immediate transaction reserves both the period and a monthly request
before the API call. Scheduled renders can consume the saved image or an
original fallback. A manual render reports an error if a required generated
image is unavailable. Daily selection uses the app time zone. The usage allowance
uses UTC months.

Successful AI responses also enter an archive independent of the render cache.
SQLite keeps a PNG until Inkstack can write it durably under
`/config/ai-images/`. The display cache protects the PNG if the archive
cannot accept it immediately. The scheduler retries transfers and writes.
Inkstack blocks deletion of a source or connection while its paid request is
in progress so the finished image can retain the connection's policy.
Completed archives retain their last policy after the connection is removed.

### Scheduling

The scheduler runs enabled devices on the global cron or their per-device
override using the app time zone. Devices can opt in to **Smart generation**.
When paired hardware has a future wake estimate, the scheduler uses it in
place of the fixed schedule. The scheduler checks for work every five seconds.
It starts generation about five minutes before wake, or at the next check when
the lead time is shorter. It rechecks the current estimate once the per-device
queue is available and records one attempt per estimate across server restarts.
Generation that has already started can finish if the estimate changes.

Missing or elapsed estimates use the configured global or per-device schedule,
including when a board is unpaired or replaced. A failed smart generation is
recorded in run history when it reaches the renderer. The next report can replace the estimate, and the fixed schedule resumes
when it expires. Manual and optional startup generation remain available
and share the per-device queue with scheduled generation.

### Device History

The History tab pages through generation runs and board check-ins together,
newest first by the time shown on each row. Expand an entry to see run details and its archived PNGs, or
the telemetry recorded when the board contacted Inkstack. When consecutive
wake and sleep reports match by uptime, History combines them in one row
with the first check-in time and the next wake estimate. The latest wake
report with uptime is held for up to two minutes to allow the sleep report
to arrive. While the timeline has a pending report, the open History tab
refreshes to show the completed cycle or the standalone report when the wait
expires. A first check-in that matches a pending wake records the estimate for
timing comparison.

Board history belongs to the Inkstack device and survives unpairing. Inkstack
deletes it when the device is deleted. Upgrades preserve the previously
stored latest check-in and last matched wake where available. Each device
keeps up to 25,000 check-ins.

The run history tracks generation results and retains the generated PNGs.
Each new archive records the output rotation for its images. History uses
that setting to orient the preview, and **Open Original PNG** opens the retained
output file. Older archives without a recorded orientation display as stored.

After generation, Inkstack prunes archive directories that exceed the
age or count limits configured in Settings. The defaults are 30 days
and 100 archives per device. Database run records remain visible after
their archived images expire.

### Fonts

The admin UI serves Inter and Manrope with its built assets. The screenshot
renderer embeds selected bundled or operator-installed font files from disk
and uses locally installed browser fonts for CSS font stacks and fallback
glyphs. The font picker loads bundled and operator-installed previews from the
same files through an authenticated endpoint. Renderer pages block network
font loads, including those requested by custom templates. Calendar layout
measures event rows again after fonts load.

### Template Editor Layout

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

### Device Integration

The firmware API uses a credential scoped to one Inkstack device. The server
stores a digest of the credential. A board profile advertises named physical
outputs, and each output can be assigned one of the device's screens. Firmware
checks in, receives the current assignments, retrieves their PNGs, and reports
the transfer results. Administrative registration and assignment changes use
the regular signed-in UI. The USB setup can save a hostname in the board's
configuration. A paired board with compatible firmware reports its active
hostname and receives a requested hostname at check-in. It persists the new
name and applies it before its next Wi-Fi connection.

The bundled [EE04](ee04-setup.md) and [dual-panel FireBeetle](firebeetle-setup.md)
firmware supports browser USB flashing and provisioning. The board fetches
the current PNG for each output, updates the panels, reports the results and
sleeps until its next configured wake. Users can install
[prebuilt firmware packages](custom-hardware.md) for custom hardware.

## Important Invariants

- Manual and scheduled generation share the same per-device queue.
- A screen replaces its previous PNG atomically after a successful render.
- The preview can correct display orientation; the original PNG retains it.
- Board credentials are scoped to one device and stored as a digest.
- History pruning leaves the latest published PNG and database run records in place.
