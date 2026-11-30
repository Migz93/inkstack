# Security

Report security issues privately to the repository maintainer. Use synthetic
credentials and redact image-link tokens, board pairing credentials and
source or Wi-Fi secrets from reports.

Inkstack is intended for a trusted network. Anyone with a screen's image
link and access to Inkstack can fetch its latest PNG. Use **Replace image
link** to revoke a shared URL. Use HTTPS for the admin UI when it is
accessed across untrusted networks.

Custom providers and templates are operator-installed code. Enable only
plugins you trust. A custom firmware driver runs on the board and can
access its Wi-Fi settings and pairing credential. Keep the runtime
configuration directory and backups private. See [Backup and Restore](docs/deployment.md#backup-and-restore).
