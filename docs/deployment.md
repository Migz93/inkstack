# Deployment

Inkstack listens on container port 9305. Map that port to a free port on the
host. Use a fresh Docker volume mounted at `/config` for a new installation.
The runtime process runs as `node`. For a bind mount, ensure the mounted
directory is writable by UID and GID 1000.

The config volume contains the SQLite database, current images, history, fonts,
and custom plugins. Use a different volume for every instance. When serving an
existing site behind a reverse proxy, forward both the UI and API under one
origin.

Back up a consistent SQLite snapshot and the hidden `.smb-credentials-key`
file together when you use saved SMB credentials. Restore the matching key
to the config directory with mode `0600`, owned by the Inkstack runtime user.

If a backup contains plaintext SMB credentials or was taken before the
one-time SQLite cleanup completed, restore it in a separate directory and
start it with a migration-capable image such as revision `9cc6e22`. If
the backup already contains encrypted credentials, supply its original key.
Verify that no plaintext SMB password rows or pending cleanup marker remain,
then use the converted database and its matching key with the current release.
Keep the original backup private because it may still contain plaintext
passwords.

Screen image URLs are share links. Limit access to the intended network or
clients, and use HTTPS for the UI when access crosses an untrusted network.
