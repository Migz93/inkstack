# Inkstack development

Read [CONTRIBUTING.md](CONTRIBUTING.md), [TESTING.md](TESTING.md), and ignored
`LOCAL.md` for the host setup. Use the disposable development container as
`node` for source edits, installs, and checks. Use the host for Git and Docker
image and container management.

The initial rebuild uses the `rebuild` branch. Follow the maintainer's
instructions when introducing protected branches, review gates, or publication
workflows.

Use separate data for development and smoke checks. Preserve the legacy
application and its runtime data. Use synthetic configuration and credentials
in fixtures. Keep host notes, database files, and device credentials outside Git.
