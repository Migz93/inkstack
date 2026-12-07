# Deployment

## Image And Container

| Setting | Default |
|---|---|
| Development image | `ghcr.io/migz93/inkstack:develop` |
| Stable images | After the first stable release, `ghcr.io/migz93/inkstack:latest` or its exact `vX.Y.Z` tag |
| Published architectures | AMD64 and ARM64 |
| Container port | `9305` |
| Container data directory | `/config` |
| Runtime user | `node` (UID and GID 1000) |

## Running It

Use the published image with the Docker or Compose example in the
[README](../README.md#quick-start). To build from the checkout, run
`docker compose up --build -d`. The repository Compose file maps port 9305
and mounts a named volume at `/config`. Change the left side of the port
mapping to use a different host port.

## Persistent Data

| Path under `/config` | Contents |
|---|---|
| `inkstack.db` | Settings, accounts, sessions, devices, screens, sources and run records |
| `output/` | Latest published PNGs |
| `history/` | Retained image archives |
| `fonts/`, `providers/` and `templates/` | Operator-installed fonts and plugins |
| `cache/` | Provider cache data |

## Container User

Give UID and GID 1000 write access to the host directory when using a bind
mount. Use separate configuration storage for each instance.

## Runtime Config

Set generation schedules, time zone and retention in the web UI. Mount local
photo folders read-only and configure sources with the mount paths as seen
by Inkstack. The runtime image sets `PORT=9305` and `CONFIG_DIR=/config`.

## Base Image Pinning

The [Dockerfile](../Dockerfile) specifies the Node image versions. Keep the
Node major aligned with `.nvmrc` and review base-image changes through the
[normal validation workflow](../TESTING.md).

## Live replacement and verification

For implementation work, replace the live Inkstack rebuild by default after
the required checks and disposable smoke test pass. Use the exact tested image
ID. Stop at validation when the maintainer asks to skip deployment or a
required check fails or remains incomplete. Documentation-only and review-only
work stays at validation.

Before replacing the live rebuild, smoke-test the exact candidate image using
[disposable storage](../TESTING.md#docker-smoke-test). Create a private
`Live recovery` record before stopping the rebuild.

- Record the live container name, its image ID, any available source revision and
  digest-pinned GHCR reference, the candidate image ID, and the deployment method.
- For standalone Docker, inspect the running container. Record the exact
  source, destination and options for every mount, including `/config` and
  any local-photo or custom-hardware binds. Record port bindings, networks,
  restart policy, runtime user, environment overrides, command, entrypoint,
  labels, health check and other host overrides. Reference secure sources for
  credentials.
- For Compose, record the project and service names, working directory, ordered
  Compose files, active profiles, environment file paths and overrides. Use a
  deployment-local override for the tested image. Verify the effective service
  resolves to that exact image and recreate with pulls and builds disabled.
- Before stopping live, verify that the recorded settings and secure sources can
  recreate the service. Verify and record a compatible rollback source. For a
  published GHCR image, record its full digest-pinned reference
  (`ghcr.io/owner/image@sha256:...`). Record the source revision when available.
  For a local rebuild, record the exact known-good commit, ensure it remains
  reachable from a durable Git ref, and verify that the required build inputs
  are available for the deployment platform. If neither path is usable, stop
  and resolve the gap before replacement. Roll back by pulling the recorded GHCR
  image reference or rebuilding from the recorded commit. Build inputs can change
  independently of Git, so a rebuild can produce a different image. Verify compatibility with the
  intended data state and smoke-test the exact rebuilt image with disposable
  storage before using it for live recovery. Do not create rollback tags or
  retain local images or stopped containers solely for rollback.
- Assess schema changes and record how to recover with a compatible image or
  [data backup](#backup-and-restore). Obtain the owner's decision if recovery
  is unverified or a restore is needed.
- Record the expected deployment labels from the live container and any owner-approved changes. Follow the local runbook for host backup integration.
- Recreate only the rebuild under its live name using the recorded settings.
  Preserve its persistent mounts and keep the original Inkstack service
  separate. Verify the image ID, Docker and HTTP health, admin access, and the
  expected deployment labels. Check a render when relevant to the change.
- After replacement passes verification, keep the private recovery record and
  confirm the recorded rollback source and any required compatible data backup
  are still available before removing unused superseded task-owned image
  references. Follow
  [Docker cleanup at task closeout](../AGENTS.md#docker-cleanup-at-task-closeout).

## Network Access

Keep Inkstack on a trusted network. When using a reverse proxy, serve the
UI, API and image paths on the same origin. Forward the original `Host` header,
including the public port when present, so Inkstack can verify browser writes.
If the proxy sends its upstream host instead, the UI will load but writes such
as sign-in and saving settings will return HTTP 403. In the Nginx location that
proxies Inkstack, set `proxy_set_header Host $http_host;`.
See the [Nginx proxy header documentation](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header).

Cookie-based clients must retain the session cookie, fetch a token from
`GET /auth/csrf-token`, and include it as `X-CSRF-Token` on writes, including
sign-in and initial setup.
Fetch a new token after sign-in or sign-out. Board requests use their own
credentials and do not need a CSRF token. Use HTTPS for the admin UI
when it crosses an untrusted network. Image links grant access to anyone
who holds the URL and can reach Inkstack.

Use the network address reachable from the board for **Board’s Inkstack
address**. It can differ from the browser address. For the bundled board,
use a local HTTP endpoint on a trusted network. See [EE04 USB Setup](ee04-setup.md).

## Backup and Restore

For a backup of the full `/config` directory, stop Inkstack until the database
and generated files have both been copied. A storage snapshot that captures
all of `/config` at the same point in time also keeps the files together. Use
SQLite's backup mechanism for a database-only backup while Inkstack is running. The database holds settings, device and source configuration,
image-link tokens, encrypted built-in source credentials and the encrypted
board setup Wi-Fi password. It also holds the credentials key. Keep the
backup private.

Include `output/`, `history/`, `ai-images/`, `fonts/`, and custom providers and templates
if you want to restore the images and assets as well. Back up any external
bind mounts used for local photos or [custom hardware](custom-hardware.md)
separately. Restore the data with the runtime permissions above, then
verify the health endpoint, admin sign-in, and a render using a restored
source.

### Older SMB credential backups

- **Encrypted with a key file.** Restore the original
  `.smb-credentials-key` alongside SQLite before the first start. Make it
  mode `0600` and give ownership to the runtime user. Inkstack imports the
  matching key into SQLite and leaves the key file available for recovery.
  If the key is missing or mismatched, restore the original and restart.
  Keep older backups and their matching keys together in private storage.
- **Plaintext passwords or pending legacy SMB cleanup.** First restore the
  backup to an isolated directory and start a migration-capable image
  such as one built from revision `9cc6e22`. Verify the SMB conversion and
  cleanup before starting the current version against that restored data.
  Supply its matching key file when moving to the current version.
- **Rollback across AI window migration 017.** Older AI-enabled builds do not
  see reservations or cached AI images saved after this migration. The current
  build can use those images again after rollback ends. Stop Inkstack, record each
  connection's limit in the private recovery record, and set all
  `ai_connections.monthly_limit` values to zero before starting the older build
  on the upgraded database. Keep AI paused on that build. Restore the recorded
  limits after returning to a healthy build that reads `ai_image_attempts`.
- **Rollback before database-backed source encryption.** Restore the
  matching pre-upgrade database snapshot and its legacy SMB key if that
  snapshot contains encrypted SMB passwords.
