# Testing

## Commands

Run these commands in the Inkstack development container as `node`. GitHub
CI runs the same checks for pushes to and pull requests targeting `develop`.

```sh
npm run lint
npm run typecheck
npm run typecheck:ui
npm run build
npm run build:ui
npm test
python3 -m unittest discover -s .devcontainer -p test_manage.py
```

Build the backend and UI before running the Node tests. The devcontainer
launcher installs Chromium Headless Shell for the render and browser tests.

## Test Coverage

| Suite | Coverage |
|---|---|
| [Application integration](tests/inkstack.test.mjs) | Admin setup, sources, generation and scheduling, image links, history, fonts, plugins and credential handling |
| [EE04 simulation](tests/inkstack.test.mjs) | Browser wizard with a mock flasher, USB setup, Wi-Fi retry, assignment, PNG delivery, telemetry and unpairing |
| [USB](tests/usb-firmware.test.mjs) and [status](tests/hardware-status.test.mjs) | Serial timeouts, acknowledgements, port release, diagnostic redaction and connection status |
| [Providers](tests/providers.test.mjs) and [templates](tests/templates.test.mjs) | Local fixtures and mocked external data, plus Chromium rendering of Hub and Calendar |
| [Development launcher](.devcontainer/test_manage.py) | Container lifecycle and ownership safeguards |

To enable the authenticated SMB test, build the disposable Samba fixture
from [its Dockerfile](tests/fixtures/smb/Dockerfile). Run the app tests
on an isolated Docker network that can reach the fixture and set
`INKSTACK_TEST_SMB_HOST` to its hostname. Use the synthetic fixture account.
The fixture enforces SMB 2 or later with signing. The test is skipped
when the variable is unset.

## Docker Smoke Test

On the Docker host, choose an unused local port and unique image tag and
container name. The example uses host port 19305 and disposable `/config`
storage.

```sh
docker build -t inkstack:smoke-example .
docker run -d --name inkstack-smoke-example --publish 127.0.0.1:19305:9305 \
  --tmpfs /config:rw,uid=1000,gid=1000,mode=0700 inkstack:smoke-example
```

Once the container reports healthy, check the application and runtime user:

```sh
docker inspect --format '{{.State.Health.Status}}' inkstack-smoke-example
curl -fsS http://127.0.0.1:19305/health
curl -fsS http://127.0.0.1:19305/setup >/dev/null
docker exec inkstack-smoke-example sh -c 'test "$(id -u)" = 1000'
```

Open `http://localhost:19305/setup` to confirm that the admin setup page
renders. Stop and remove the test container, which also discards its tmpfs.

```sh
docker stop inkstack-smoke-example
docker rm inkstack-smoke-example
```

For the live rebuild, follow [Live replacement and verification](docs/deployment.md#live-replacement-and-verification).

## Docker cleanup after validation

Follow [Docker cleanup at task closeout](AGENTS.md#docker-cleanup-at-task-closeout) for the smoke image and any disposable Samba fixture containers, images, volumes and network created for the run. The smoke container's `/config` is tmpfs. Preserve the original service, the rebuild's persistent data and the retained legacy development home.

For [custom firmware builds](docs/custom-hardware.md#build-firmware-when-needed), record the temporary builder container and image tag and any separately tagged compile image. Keep the profile sources and required compiled output. Stop and remove the temporary builder after the outputs are verified, then remove its unused task images. Include Arduino toolchain and download layers in the builder cache review.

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

The **EE04 firmware** GitHub workflow builds the bundled firmware on matching
`develop` changes or manual dispatch. A compiled bundle confirms the toolchain
build. The board check covers USB, network reachability, panel refresh and
timed wake.
