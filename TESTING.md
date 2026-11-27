# Testing

From the development container, run:

```sh
npm run lint
npm run typecheck
npm run typecheck:ui
npm run build
npm run build:ui
npm test
python3 -m unittest discover -s .devcontainer -p test_manage.py
```

The integration test uses disposable storage and a local calendar. It exercises
admin setup, PNG delivery, source assignment and failure, link replacement,
template changes, scheduling, history, fonts, and custom plugin enablement.
The EE04 simulation checks browser flashing orchestration with a mock flasher,
USB provisioning, assignments, PNG downloads, telemetry, and credential
rotation. It also covers lost USB acknowledgements, private diagnostic output, offline status and recovery after status polling fails. USB unit tests cover silent firmware, rejected settings and releasing the port. Flashing a physical board still requires a hardware test.
Provider tests exercise the built-ins using local files or mocked responses.
Set `INKSTACK_TEST_SMB_HOST` to the hostname of the disposable Samba fixture
from `tests/fixtures/smb/Dockerfile` on an isolated Docker network to enable the
authenticated SMB browser and generation test. The fixture uses synthetic
credentials and requires SMB2 or later with signing.
Template tests exercise Hub settings and all Calendar views.

For a Docker smoke test, build a uniquely tagged image and use a fresh volume or
tmpfs for `/config`. Confirm the app runs as `node`, becomes healthy, and serves
the setup page, then remove the test container and its disposable storage.
