# Security Policy

## Reporting A Vulnerability

Please report security-sensitive problems privately. Use GitHub's private
vulnerability reporting flow for this repository if enabled, or contact the
maintainer through a private channel.

Include a short description, the affected version or commit, reproduction
steps, the expected impact and any mitigation you can suggest. Use synthetic
credentials and redact image-link tokens, board pairing credentials, source
credentials and Wi-Fi secrets.

## Disclosure Expectations

Allow time for investigation and a fix before public disclosure. The maintainer
aims to acknowledge reports promptly and coordinate disclosure once users can
protect themselves.

## Scope

Reports are especially useful for authentication, session and token handling,
privilege boundaries, code execution, container security and unsafe defaults.
Inkstack also accepts reports involving image links, board provisioning,
firmware credentials and custom providers or templates.

### Deployment And Device Security

Keep Inkstack on a trusted network. Anyone with a screen's image URL and
network access can fetch its latest PNG. Use **Replace image link** to revoke
a shared URL. Use HTTPS for the admin UI across untrusted networks.

Custom providers and templates are operator-installed code. Enable only
plugins you trust. Custom firmware runs on the board with access to its Wi-Fi
settings and pairing credential. Keep runtime configuration and backups
private. See [Backup and Restore](docs/deployment.md#backup-and-restore).

## Supported Versions

Security fixes are handled on `develop` and shipped through the stable release
process after the stable channel launches. Check GitHub Releases and the GHCR
tag for the build you run.

## Security Scanning

| What's scanned | Scanner | Where it runs | Where findings appear |
|---|---|---|---|
| AMD64 and ARM64 Docker images | Trivy, for fixable high and critical vulnerabilities | Development and release publishing, against the published digest | Code scanning categories `trivy-linux-amd64` and `trivy-linux-arm64` |
| Workflows, JavaScript/TypeScript, Python and C/C++ | CodeQL | GitHub-managed setup until the repository switches to [the checked-in workflow](.github/workflows/codeql.yml), which scans PRs to and pushes on `develop` and `main`, plus weekly and manual runs | Code scanning alerts |
| npm dependencies, GitHub Actions and Docker base images | Dependabot | Daily version update checks in `.github/dependabot.yml` | Dependabot PRs, plus alerts where GitHub's dependency graph supports them |

### Philosophy — Fix Vs Dismiss

Fix findings with a realistic impact when the change improves safety or
correctness. Dismiss demonstrable false positives or explicitly accepted
risks with evidence. When an upstream fix is pending, record the impact
and any mitigation before deciding how to proceed.

### Dismissing An Alert

Choose the applicable GitHub dismissal reason and explain why it fits.
See [Security Findings](docs/workflow.md#security-findings) for the
maintainer review process.
