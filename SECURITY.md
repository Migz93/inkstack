# Security

Report security issues privately to the repository maintainer. Use synthetic
credentials and remove any image-link tokens from reports.

Inkstack is intended for a trusted network. The admin UI creates image links
that can be opened by anyone who holds the URL. Regenerate a screen's link to
revoke the previous one. Put the UI behind HTTPS when it is accessed across
untrusted networks.

Custom providers and templates are operator-installed code. Enable them only
from sources you trust and keep the runtime configuration directory private.
