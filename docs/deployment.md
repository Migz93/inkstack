# Deployment

## Docker

Run `docker compose up --build -d` from the checkout. Compose maps host port
9305 to container port 9305 and mounts a named volume at `/config`. To use a
different host port, change the left side of the port mapping.

The runtime process runs as `node` (UID and GID 1000). If you replace the
named volume with a bind mount, give that user write access to the directory.
Use separate configuration storage for each Inkstack instance.

## Network Access

Keep Inkstack on a trusted network. When using a reverse proxy, serve the
UI, API, and image paths on the same origin. Use HTTPS for the admin UI
when it crosses an untrusted network. Image links grant access to anyone
who holds the URL and can reach Inkstack.

Use the network address reachable from the board for **Board’s Inkstack
address**. It can differ from the browser address. For the bundled board,
use a local HTTP endpoint on a trusted network. See [EE04 USB Setup](ee04-setup.md).

## Backup and Restore

Back up `/config`, including a consistent snapshot of `inkstack.db`. Stop
Inkstack while copying the directory, or use SQLite's backup mechanism for
the database. The database holds settings, device and source configuration,
image-link tokens, encrypted built-in source credentials and the encrypted
board setup Wi-Fi password. It also holds the credentials key. Keep the
backup private.

Include `output/`, `history/`, `fonts/`, and custom providers and templates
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
- **Rollback before database-backed source encryption.** Restore the
  matching pre-upgrade database snapshot and its legacy SMB key if that
  snapshot contains encrypted SMB passwords.
