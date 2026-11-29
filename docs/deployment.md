# Deployment

Inkstack listens on container port 9305. Map that port to a free port on the
host. Use a fresh Docker volume mounted at `/config` for a new installation.
The runtime process runs as `node`. For a bind mount, ensure the mounted
directory is writable by UID and GID 1000.

The config volume contains the SQLite database, current images, history, fonts,
and custom plugins. Use a different volume for every instance. When serving an
existing site behind a reverse proxy, forward both the UI and API under one
origin.

Back up a consistent SQLite snapshot. It contains encrypted source credentials,
the encrypted board setup Wi-Fi password, and the credentials key. Treat the
snapshot as sensitive.
A backup made after this upgrade restores the credentials with the database.

An older backup with encrypted SMB passwords needs its original
`.smb-credentials-key` file alongside SQLite on the first start. Inkstack
imports the matching key into SQLite and leaves the old file available for
recovery. The file must be mode `0600` and owned by the runtime user.
If the file is missing or does not match, restore the original and restart.
Keep older backups and their matching legacy keys together in private storage.

For a backup with plaintext SMB passwords or pending legacy SMB cleanup,
first use a migration-capable image such as revision `9cc6e22` in a separate
restore directory. Verify that the SMB conversion and cleanup finished,
then start this release with the converted database and its matching key.

Before rolling back to a release that predates database-backed source
encryption, restore a matching database snapshot from before the upgrade
and supply its legacy SMB key if it contains encrypted SMB passwords.

Screen image URLs are share links. Limit access to the intended network or
clients, and use HTTPS for the UI when access crosses an untrusted network.
