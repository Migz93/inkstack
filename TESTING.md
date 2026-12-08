# Testing

Inkstack uses Node's test runner for isolated server tests and Playwright
browser scenarios against a disposable Inkstack instance. Firmware packages
and physical panels have separate validation steps.

## Docker Pull Request Checks

| Workflow check | What it checks |
|---|---|
| Application and launcher checks | Lint, backend and UI type checks and builds, Node tests, and development launcher tests |
| Docker AMD64 build and startup | Production build, fresh writable `/config`, Docker health, `/health` and `/setup`, SQLite, process UID 1000, and both bundled sets of flash files |
| Docker ARM64 build | Production build under QEMU |

PRs and pushes to `main` run these checks. Both development and stable
publishing also run them for the exact revision before pushing to GHCR.
ARM64 coverage verifies the image build. AMD64 also verifies startup.
See [Workflow Reference](docs/workflow.md#docker-pull-request-checks).

## Commands

Run in the Inkstack development container as `node`. Build before running
the Node tests. The launcher installs Chromium Headless Shell.

| Command | What it does |
|---|---|
| `npm run lint` | Runs ESLint |
| `npm run typecheck` | Checks backend TypeScript |
| `npm run typecheck:ui` | Checks UI TypeScript |
| `npm run build` | Builds the backend |
| `npm run build:ui` | Builds the Vite UI |
| `npm test` | Runs the Node test suite, including browser scenarios |
| `python3 -m unittest discover -s .devcontainer -p test_manage.py` | Tests the development launcher |

## Server Tests

`npm test` discovers `tests/*.test.mjs`. Persistence tests use temporary
SQLite data and local or mocked sources. Build the backend and UI first.

## Playwright End-To-End Tests

The [application integration test](tests/inkstack.test.mjs) starts its own
instance, creates a test account and signs in through the browser. It runs
with `npm test`. Use a separate disposable instance and a fresh browser
context for manual setup checks.

The mobile suite runs touch scenarios in Chromium by default. To repeat them
with Playwright WebKit as well, install WebKit and its OS libraries in the
disposable devcontainer and run:

```sh
INKSTACK_TEST_MOBILE_WEBKIT=1 node --test tests/mobile-ui.test.mjs
```

The suite uses phone viewports and touch emulation in both orientations. Check
browser chrome, the on-screen keyboard, native pickers and swipe gestures in
iOS Safari and Android Chrome on a phone when validating mobile UI changes.

## Test Suite

| Suite | Coverage |
|---|---|
| [Application integration](tests/inkstack.test.mjs) | Admin setup, sources, fixed and smart generation, image links, combined history pagination, fonts, plugins and credentials |
| [AI image sources](tests/ai-images.test.mjs) | Mocked generation and edits, context, calendar overrides, shared limits, and AI connection editing |
| [Full Frame](tests/full-frame.test.mjs) | Chromium rendering, Smart fallback and strict Match screen behavior |
| [Mobile admin UI](tests/mobile-ui.test.mjs) | Touch navigation, account menu, setup, sign-in, device and screen editing, previews, tabs and source editing |
| [Browser EE04 simulation](tests/inkstack.test.mjs) | Mocked flashing, USB setup, Wi-Fi retry, assignment, PNG delivery, telemetry, check-in history and unpairing |
| [USB](tests/usb-firmware.test.mjs) and [hardware status](tests/hardware-status.test.mjs) | Serial timeouts, acknowledgements, port release, diagnostic redaction and connection status |
| [Daily wake](tests/daily-wake.test.mjs) | Local calendar scheduling and daylight saving transitions |
| [Providers](tests/providers.test.mjs) and [templates](tests/templates.test.mjs) | Local fixtures, mocked external data and Chromium rendering of Hub and Calendar |
| [Browser API client](tests/api-client.test.mjs) | Request cancellation while sharing a CSRF token request |
| [Development launcher](.devcontainer/test_manage.py) | Container lifecycle and ownership safeguards |

To enable the authenticated SMB test, build the disposable Samba fixture
from [its Dockerfile](tests/fixtures/smb/Dockerfile). Run the app tests
on an isolated Docker network that can reach the fixture and set
`INKSTACK_TEST_SMB_HOST` to its hostname. Use the synthetic fixture account.
The fixture enforces SMB 2 or later with signing. The test is skipped when
the variable is unset.

## Adding New Tests

Add a focused `*.test.mjs` file under `tests/` or extend the relevant suite.
Use an isolated database and fixture providers for server behaviour. Use
the browser harness for UI, setup and simulated USB behaviour. Update the
coverage table when adding a suite.

## Manual Smoke Test

### Docker Smoke Test

Record the source revision, exact task resources and test results in private
storage. Check that both devcontainer dependency sets match their lockfiles.
Recheck the source revision and Docker build context before building, including
ignored files that the Docker context still includes. Use a unique candidate tag
and verify the image ID on the disposable container. The example below uses a loopback port and fresh storage.

```sh
docker build -t inkstack:smoke-example .
inkstack_image_id=$(docker image inspect --format '{{.Id}}' inkstack:smoke-example)
docker run -d --name zdev-inkstack-smoke-example --publish 127.0.0.1:19305:9305 \
  --tmpfs /config:rw,uid=1000,gid=1000,mode=0700 "$inkstack_image_id"
```

Wait for Docker health, then verify HTTP, a writable `/config`, SQLite access,
the runtime process UID and both flash bundles. The AMD64 CI job checks those
conditions automatically.

```sh
docker inspect --format '{{.State.Health.Status}}' zdev-inkstack-smoke-example
curl -fsS http://127.0.0.1:19305/health
curl -fsS http://127.0.0.1:19305/setup >/dev/null
docker exec -i zdev-inkstack-smoke-example sh -es <<'SMOKE'
  test "$(id -u)" = 1000
  test "$(awk '/^Uid:/ { print $3 }' /proc/1/status)" = 1000
  touch /config/.smoke-write-check
  rm /config/.smoke-write-check
  node -e 'const db = require("better-sqlite3")("/config/inkstack.db", {readonly: true, fileMustExist: true}); db.prepare("SELECT 1").get(); db.close()'
  for directory in /app/firmware/seeed-ee04/gdep073e01 /app/bundled-hardware/firebeetle-dual-spectra6/firmware; do
    for file in application.bin bootloader.bin boot-app.bin partitions.bin; do
      test -s "$directory/$file"
    done
  done
SMOKE
```

Open `http://localhost:19305/setup` in a fresh browser context to confirm
the page renders. If the browser is remote, forward the loopback port to it
over SSH. Use synthetic configuration and sources for changes that need
configured validation.

### Disposable test cleanup

After checking ownership and concurrent use, stop and remove the test
container. Its tmpfs is discarded on removal.

```sh
docker stop zdev-inkstack-smoke-example
docker rm zdev-inkstack-smoke-example
```

Follow [Docker cleanup at task closeout](AGENTS.md#docker-cleanup-at-task-closeout)
for the smoke image and any disposable Samba fixtures or other test resources.
Preserve the original service, the rebuild's persistent data and the retained
legacy development home.

### Live replacement and verification

After the required checks and disposable smoke test pass, deploy the exact
tested image ID to the live rebuild by default for implementation work.
Stop at validation when the maintainer requests it or a required check is
unsuccessful or incomplete. Follow the
[deployment procedure](docs/deployment.md#live-replacement-and-verification)
to preserve runtime settings and verify the new container.

## Physical EE04 Validation

The simulation covers the wizard and server, including a lost USB
acknowledgement and status-poll recovery. To confirm a change to firmware
or provisioning on hardware, use an approved test board and a separate
Inkstack instance. Follow [EE04 USB Setup](docs/ee04-setup.md) and check:

1. Flash over USB and verify a fresh Wi-Fi check-in from the board's network.
2. Assign an 800 × 480 screen, generate an image and confirm both the panel
   refresh and the **Image displayed** report.
3. Save a short test wake interval. Confirm the board picks it up on check-in,
   sleeps and wakes by itself, then restore the intended interval.
4. With the published image unchanged, confirm that a timed wake checks in
   without a visible refresh. Change the generated image and check that it
   refreshes once. Reset the board and verify that a full refresh is attempted.
5. With USB unplugged and a battery attached, compare the Hardware tab's
   voltage to a meter. When testing at low voltage, confirm the board draws
   the warning over an unchanged image and clears it after charging. Check
   that the shared PNG stays free of the icon.

The Docker image packages the precompiled firmware from the repository for
both boards. CI checks the packaged flash files during the AMD64 smoke test.
See [Updating Bundled Firmware](CONTRIBUTING.md#updating-bundled-firmware)
when rebuilding the packages. The board check covers USB, network
reachability, panel refresh and timed wake.

## Physical FireBeetle Validation

Use an approved board and separate Inkstack instance. Follow the
[FireBeetle USB setup guide](docs/firebeetle-setup.md). Pair over USB,
assign a distinct screen to each connected panel and verify that each
panel refreshes from its assigned PNG. With USB unplugged and a battery
attached, verify timed wake and check-in, compare the reported voltage with
a meter, and confirm that the battery icon appears on both panels at or
below 10%. With USB power and the battery unplugged, reset the board and
record whether the current Battery reading clears after the pre-sleep
check-in. The reading should clear if the firmware rejects the USB-only
sample. A reading can still appear if the charger produces a plausible,
stable voltage with the battery disconnected. See the
[FireBeetle battery detection notes](docs/firebeetle-setup.md#battery-voltage-and-display-updates).

## Physical Hostname Validation

On each board, select a hostname in Flash & Pair, then compare the reported
hostname in Hardware with the router's DHCP client list. Reset the board
and confirm that it reports the same name after it reconnects. Save a
different hostname from Hardware, let the board check in and then let it
wake on its schedule. Confirm that the new name is reported after
reconnecting, and that image delivery continues on subsequent wakes.
