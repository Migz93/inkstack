# Technical Docs

This folder is Inkstack's long-term technical reference area. It also contains
the guides for setting up screens, sources and boards.

## Where Information Lives

| Kind of information | Where it goes |
|---|---|
| Always true, needed on every task | [AGENTS.md](../AGENTS.md) |
| True only while doing a particular kind of work | The matching guide below |
| Development setup and test coverage | [CONTRIBUTING.md](../CONTRIBUTING.md) and [TESTING.md](../TESTING.md) |
| Security reporting and guidance | [SECURITY.md](../SECURITY.md) |
| True only for one branch or issue | The issue, PR or applicable private task record |

## Shared Docs

These guides follow the same structure as Hubarr's technical reference, with
Inkstack's own commands and behaviour.

| Doc | Read it when |
|---|---|
| [architecture.md](architecture.md) | You need the project layout, storage model or subsystem overview |
| [deployment.md](deployment.md) | Changing Docker, ports, bind mounts or runtime configuration |
| [workflow.md](workflow.md) | Preparing a PR, checking image publishing, triaging alerts or writing logs |
| [maintenance.md](maintenance.md) | Changing background cleanup, retention or deletion behaviour |
| [colour-scheme.md](colour-scheme.md) | Choosing a colour for a UI element or interactive state |

## Inkstack Docs

| Doc | Read it when |
|---|---|
| [screens-and-sources.md](screens-and-sources.md) | Creating screens, connecting sources, scheduling renders or sharing a PNG |
| [ee04-setup.md](ee04-setup.md) | Flashing, pairing or troubleshooting an EE04 and GooDisplay panel |
| [firebeetle-setup.md](firebeetle-setup.md) | Flashing, pairing or wiring a dual-panel FireBeetle |
| [custom-hardware.md](custom-hardware.md) | Installing prebuilt firmware for other ESP32 and ESP32-S3 board and panel combinations |

## Maintenance Rule

When a major feature or long-lived behaviour changes, update its guide in
the same branch or PR. If no existing guide fits, add a topic guide and
link it from this index. Keep host setup in the ignored local runbook and
task evidence in private storage.
