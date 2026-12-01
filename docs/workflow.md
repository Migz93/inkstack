# Workflow Reference

Read [AGENTS.md](../AGENTS.md) for the branch rules, local environment and
owner gates that apply to every task.

| Section | When you need it |
|---|---|
| [GitHub CLI Usage](#github-cli-usage) | Preparing a GitHub operation |
| [AI Sign-Off For GitHub Text](#ai-sign-off-for-github-text) | Writing a commit, PR description or issue |
| [Pull Request Description Format](#pull-request-description-format) | Preparing a draft PR |
| [Docker Pull Request Checks](#docker-pull-request-checks) | Checking build and startup coverage |
| [Pull Request Conventions](#pull-request-conventions) | Opening or merging a PR |
| [Independent Review and Draft PR Gate](#independent-review-and-draft-pr-gate) | Completing changes on a task branch |
| [CodeRabbit Review Process](#coderabbit-review-process) | Running an authorized independent CLI review |
| [Release Process](#release-process) | Checking a published development image |
| [Release Notes](#release-notes) | Preparing a maintainer-requested release |
| [Security Findings](#security-findings) | Triaging a Trivy or Dependabot alert |
| [Implementation Expectations](#implementation-expectations) | Writing new code |

## GitHub CLI Usage

Run authenticated Git and `gh` commands on the host. Verify the current
head, intended base and repository before any GitHub write. For an authorized
draft PR, use `gh pr create --draft --base develop --title "<title>" --body-file <file>`.
Check CI with `gh pr checks <number>`.

## AI Sign-Off For GitHub Text

Use a `Co-Authored-By` trailer on AI-assisted commits. Sign AI-written PR
descriptions, issue bodies and comments with the agent's name.

## Pull Request Description Format

```markdown
## Summary

Describe what changed and why.

## Changes

- Group related changes.

## Test plan

- List the checks run and note any verification gaps.
```

Call out release or Docker publishing changes, auth, migrations, user-facing
setup and board, firmware or source integration changes. Record any physical
board checks that still need to run.

## Docker Pull Request Checks

`.github/workflows/ci.yml` builds a production image on an AMD64 runner.
It starts an unconfigured instance with fresh tmpfs storage, checks `/health`
and `/setup`, verifies the runtime UID and checks both bundles for all four
flash files. The application and launcher checks run separately. See
[TESTING.md](../TESTING.md) for local commands and coverage.

## Pull Request Conventions

Target `develop` with a focused draft and a semantic title such as `docs:`,
`fix:` or `feat:`. Keep the PR draft while fixes or required verification
are pending. Follow the maintainer's instructions before marking it ready or
merging it.

## Independent Review and Draft PR Gate

Run the required checks and commit the intended work. Review the exact
`origin/develop` base and task-branch head with the independent reviewer
configured by the applicable workspace instructions. Resolve valid findings,
review the fixes in a delta, then request a fresh full pass after a clean
delta. A clean full pass on the current base and head clears the changeset.
Record exact revisions and the review result privately. Repeat the applicable
review if the base or head changes. Follow the owner's gates for pushing,
CodeRabbit, draft PR creation and merging.

## CodeRabbit Review Process

After independent clearance, follow the maintainer's instructions on whether
to run CodeRabbit or proceed without it. Run an authorized CLI review on the
host from a clean checkout with a freshly fetched base:

```sh
coderabbit review --agent --committed --base origin/develop -c AGENTS.md docs/workflow.md
```

Record the result and run count privately. Changes after CodeRabbit return to
the independent review loop before another CLI review or PR.

## Release Process

Inkstack's default and integration branch is `develop`.
[Develop Docker Publish](../.github/workflows/develop.yml) publishes AMD64
and ARM64 images to GHCR with the `develop` and `sha-<short-sha>` tags.
Verify the publish succeeded for the intended revision and check the image's
digest and source labels before using it. Follow
[Deployment](deployment.md#live-replacement-and-verification) for an
authorized live update. The [EE04 firmware workflow](../.github/workflows/firmware.yml)
builds a separate downloadable bundle.

## Release Notes

When the maintainer requests release notes, start with the user-visible
changes and upgrade steps. List fixes, security and maintenance work,
documentation, Docker references and relevant PRs. Record any firmware
compatibility or hardware validation requirements. Inkstack currently uses
development images as its published application builds.

## Security Findings

See [SECURITY.md](../SECURITY.md) for scanners and supported reporting
channels. Explain the finding, affected component and realistic impact before
recommending a fix or dismissal. For a proposed dismissal, include the GitHub
reason and wording that explains the evidence. Get the maintainer's direction
before dismissing an alert.

## Implementation Expectations

### Checks

Use the commands in [TESTING.md](../TESTING.md#commands). For changes to runtime,
firmware or deployment behaviour, follow the relevant disposable and hardware
verification steps.

### Logging

Log failures and significant transitions where they are needed for operation
and support. Include enough context to connect a render or check-in to its
device and result. Redact source credentials, Wi-Fi secrets, pairing
credentials and image-link tokens from logs and diagnostics.

### Code Comments

Explain why an edge case, recovery path or hardware constraint requires
special handling. Keep straightforward behaviour clear through names and
structure.

## PR Title And Release Automation

Use semantic titles to make the change visible in the PR list and merge history.
Image publishing follows the `develop` branch and firmware build triggers
follow their workflow configuration.
