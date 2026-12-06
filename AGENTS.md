# Agent Guidelines

Read applicable ancestor instructions and ignored `LOCAL.md` before starting
work. Keep host setup in the local runbook and task evidence in private
storage.

## Project Facts

| | |
|---|---|
| App name | `inkstack` |
| Port | `9305` |
| Container data directory | `/config` |
| Workspace path | `/workspaces/inkstack` |
| Integration branch and review base | `develop` and `origin/develop` |
| Version files | Root `package.json` and `package-lock.json`. The backend reads the package version at runtime and the UI uses it from `/health`. |
| Checks and test suite | [TESTING.md](TESTING.md) |
| Integrations to flag in review | Board provisioning, firmware, external sources and image publishing |

## Before You Start — What To Read

| If you're about to… | Read |
|---|---|
| Start the devcontainer or work on a branch | [CONTRIBUTING.md](CONTRIBUTING.md) and ignored `LOCAL.md` |
| Prepare a PR, review, release or security triage | [Workflow Reference](docs/workflow.md) |
| Run checks or validate a Docker image or board | [TESTING.md](TESTING.md) |
| Change Docker, ports, storage or configuration | [Deployment](docs/deployment.md) |
| Change rendering, persistence or device integration | [Architecture](docs/architecture.md) |
| Change cleanup or retention | [Maintenance](docs/maintenance.md) |
| Pick a colour for the admin UI | [Colour Scheme](docs/colour-scheme.md) |

The [documentation index](docs/README.md) lists the remaining guides.

## Where You're Running

Inspect the checkout, mounts and concurrent use before starting the
disposable development container. Edit source, install dependencies and run
checks in the container as `node`. Use the host for Git, reviews and Docker
image and container management.

## Live Container Conventions

Use separate storage and synthetic configuration for development and smoke
checks. Keep credentials and database files outside Git. Preserve the legacy
application and its runtime data. Confirm with the maintainer before flashing
physical hardware or changing the legacy service.

## Rebuilding The Container After Code Changes

Build a uniquely tagged candidate and use the
[manual smoke test](TESTING.md#manual-smoke-test) to validate it with fresh
storage. For implementation work, replace the running Inkstack rebuild with
the exact tested image by default after required checks, disposable startup
and health checks pass. Follow the
[deployment procedure](docs/deployment.md#live-replacement-and-verification)
to preserve live data and runtime settings and verify the replacement.

Stop at validation if the maintainer asks to skip deployment or a required
check fails or remains incomplete. Documentation-only and review-only tasks
do not trigger deployment.

## Docker cleanup at task closeout

Apply this checklist after successful validation, failed checks and cancellation.
Follow the project's teardown timing, active-job checks and deployment gates.

1. Record exact container names and IDs, image tags and IDs, volume names and any isolated builder name in the private task record as resources are created. Keep host setup in the local runbook.
2. Before removal, confirm task ownership, inspect mounts and check references from running and stopped containers, builds and concurrent work. A name prefix alone does not establish ownership. Defer cleanup if ownership or use is unclear.
3. Stop and remove task-owned disposable containers, then remove unused task-owned disposable volumes and superseded candidate, test and generated devcontainer images. Remove images by exact recorded tag or ID without forcing removal. Preserve resources needed for pending work and keep live images, persistent data and explicitly retained volumes.
4. After live replacement and its recovery path are verified, retain the private
   recovery record and remove unused superseded task-owned image references.
   Use the recorded GHCR image reference or Git commit for rollback. Do not
   create rollback tags or keep local images or stopped containers solely
   for rollback. Existing retained resources still require owner release and
   concurrent-use checks before removal.
5. Run `docker buildx du --builder <name>` to check cache usage and reclaimable space for the selected builder. Reclaim isolated task cache only after confirming the builder is task-owned and idle. Manage shared cache separately under a builder-scoped maintenance policy with age or size limits and an active-build check. Keep host-wide pruning out of task closeout.
6. Verify removals and record retained or deferred resources and the reason in the private task handoff.

## GitHub Workflow

The maintainer controls GitHub writes and reviews. Obtain the maintainer's
approval for a push, CodeRabbit, PR creation, marking ready, merging or a
release. The gates below apply to every changeset. The mechanical
detail — PR body format, `gh` commands, release steps, security findings —
lives in [docs/workflow.md](docs/workflow.md).

### Before Starting Any Work — Branch Check (Mandatory)

Before writing or editing any code, **always check the current branch** with
`git branch --show-current`. Then act on what you find:

| Current branch | Situation | Action |
|---|---|---|
| `develop` | On the integration branch | Create a new `type/description` branch from `develop` and switch to it |
| `main` | On the stable branch | Create a new `type/description` branch from `develop` (not main) and switch to it |
| `feat/*`, `fix/*`, `chore/*` etc. | Already on a work branch | Continue work here — no new branch needed |
| Something unexpected | Unfamiliar branch | Ask the user before proceeding |

Do this **before** making any edits, installs, or file changes. Never start work
and then create the branch after the fact.

---

### The Full Development Flow

This is the required workflow for all changes. Follow it every time, in order:

```
type/branch-name branch → PR into develop → develop → chore/bump-version → PR into develop → PR into main → tag → release
```

**Step by step:**

1. **Start a new branch** from `develop` for every piece of work — features, bug
   fixes, chores, CI changes, everything — unless the branch check above found
   you already on this work's branch. Never commit new work directly to
   `develop` or `main`.
   - Branch naming: `feat/short-description`, `fix/short-description`,
     `chore/short-description`, `ci/short-description`, `docs/short-description`
2. **Do the work** on that branch. Commit as many times as needed.
3. **Complete the review gate.** Pass the required checks and complete the
   independent cross-AI review first. Once a full pass is clean, offer the
   optional CodeRabbit review as described in "The Review Gate" below.
4. **Open a PR** from that branch into `develop`. This is what feeds the release
   notes — the PR title becomes the changelog entry. Use a semantic title
   (`feat:`, `fix:`, `chore:`, etc.). Open it as a draft; see
   [docs/workflow.md](docs/workflow.md)'s Pull Request Conventions for when to
   mark it ready for review.
5. **Merge an ordinary work PR** into `develop` with a squash merge
   (`gh pr merge --squash --delete-branch`). Delete the branch after merging.
   Use a merge commit for ancestry-reconciliation PRs; do not delete their
   branch automatically.
6. **Repeat** steps 1–5 for each piece of work. `develop` accumulates all the
   merged PRs.
7. **When ready to release**, create a `chore/bump-version-X.Y.Z` branch from
   `develop`, bump the version files, open a PR into `develop`, and squash-merge
   it. A version-only bump skips the review gate; a bump with logic changes
   follows the ordinary gate. See the explicit exception below.
8. **Open a draft PR** from `develop` into `main`, then take it through the
   narrow [Release PR Review](#release-pr-review). Mark it ready only once
   release-safety blockers are resolved or accepted and no further fixes are
   pending. Merge it with a merge commit (`gh pr merge --merge`),
   never a squash merge. This preserves `develop` ancestry on `main` and avoids
   future release conflicts. This triggers Release Drafter to generate
   release notes from all the PR titles since the last release.
9. **Tag the resulting release merge commit on `main`** with `vX.Y.Z` and push
   the tag. This triggers CI and then the Docker publish when CI passes.
10. **Publish the GitHub release** — review the auto-generated draft and publish
    it after verifying the tagged image publish.

---

### The Review Gate (Mandatory)

Implement and validate the work on its task branch, commit the intended changes,
and complete the independent cross-AI review before offering CodeRabbit. Follow
applicable workspace instructions to arrange the reviewer. If those instructions
authorize automated review, use it without requiring manual prompt relaying.
The repository defines the review sequence; local CLI orchestration, account
setup and session handling belong in workspace instructions or ignored local
documentation.

Once a full cross-AI pass is clean, offer these choices:

> 1. Run a CodeRabbit CLI review
> 2. Skip CodeRabbit and open the draft PR

CodeRabbit is optional. An explicit owner instruction to run or skip it already
supplies that choice; do not ask again for the same step. Open an authorized
draft PR after a clean CodeRabbit result on unchanged cross-reviewed commits
or an explicit owner decision to skip or accept the CodeRabbit result.
Review clearance does not authorize marking it ready or merging it.

**This gate applies to:** ordinary work-branch PRs, including documentation.

**Version-only bump PRs in step 7 skip this gate:** run the required checks and
open their draft PR directly, because they only update version values. A bump
that includes logic changes must follow the ordinary work-branch review gate.

The `develop` to `main` release PR follows the separate
[Release PR Review](#release-pr-review) after it is opened as a draft.

#### Ordering rules

- Cross-AI review comes first. Use CodeRabbit sparingly after a clean full pass.
- Code or documentation edits made after CodeRabbit return to the cross-AI
  fix/delta/full cycle, which must reach a clean full pass again before another
  CodeRabbit review is offered.
- After a CodeRabbit run, report its outcome and run count. If edits were
  needed, finish cross-review and offer another CodeRabbit run or proceeding
  with an owner-approved disposition; do not silently run another CLI review.
- Failed, incomplete, rate-limited and stale reviews never count as clean.
  Follow workspace limits and obtain the owner's direction if clearance cannot
  be reached. Do not reset review counts to evade limits.

---

#### The Cross-AI Review

The implementer and reviewer must be different people or agents. Use the
independent reviewer and review mechanism configured by applicable workspace
instructions or agreed with the project owner. If none is available, arrange
one with the owner rather than treating self-review as independent review.

The implementer makes changes; the reviewer assesses the changeset. These
roles do not require a particular vendor, CLI, host or manual copy-and-paste
process. Keep those local arrangements outside repository documentation.

**The review loop** (the implementer drives this state machine — never wait for
the user to ask "what's next" or "can you do a full review"):

| Last review was... | Result | Next step |
|---|---|---|
| Full | Clean | The changeset is cleared — offer CodeRabbit or open the draft PR if the owner already declined it |
| Full | Findings | Resolve each finding (see below), then request a **delta review** scoped to just the fix/disposition |
| Delta | Clean | Automatically request a new **full review** from scratch — a clean delta is never the finish line |
| Delta | Findings | Resolve each finding (see below), then request another **delta review** |

In words: the first review of a changeset is always a full review of the whole
diff. From there, keep alternating — a delta review after every round of fixes,
and once a delta review comes back clean, immediately trigger one more full
review from scratch, offered without being asked, before considering the
changeset done. Only a **full** review pass coming back clean clears it; a clean
delta review alone is never sufficient. Keep alternating full ⇄ delta-until-clean
until a full pass finds nothing new. This catches things a narrow delta view
misses (e.g. the same unsafe pattern repeated elsewhere in the codebase) while
keeping most rounds cheap.

**A review result is tied to the exact commit and base it reviewed, not to the
branch in general.** Always state the commit SHA being reviewed *and* the base
commit it was diffed against, in both the review request and the response. If
either moves before the PR is opened — a new commit is pushed, or the base
shifts because more work merged into `develop` — the prior result is void, even
if it was "Clean." Request a new review: a delta review if only expected fix
commits were added, a full review if the base itself changed underneath the
changeset.

**What counts as a finding (and what doesn't):** a finding is something
incorrect, inconsistent with the rest of the codebase, or likely to mislead a
future reader. Purely optional suggestions — stylistic preference, an
alternative phrasing with no material difference, a nice-to-have that doesn't
fix an actual problem — are not findings. The reviewer should call these out as
optional explicitly; the implementer can take or leave them freely, and doing
either does not block a "Clean" result or require a delta review.

**Resolving a finding:** "findings" doesn't mean every suggestion must be
applied as-is. If the implementer agrees, fix it. If the implementer disagrees,
it should respond to the reviewer with its reasoning and evidence instead of
silently applying (or silently ignoring) the suggestion. The reviewer
re-evaluates against that reasoning. If they still disagree after that exchange,
surface it to the user for a decision — neither agent unilaterally overrides the
other. Whatever the outcome — a code change or a deliberate no-change — send it
through the next delta review like any other resolved finding, so the reviewer
confirms the final state before the next full pass.

**Review coordination:** the implementer tracks review state and proactively
drives the next delta or full pass using the workspace's review mechanism.
Manual relay is only needed when the chosen arrangement requires it; do not
make the owner copy prompts when local automation is available. Record exact
reviewed revisions and outcomes, keeping host-specific records private.

Push the task branch only with maintainer approval. Open its draft PR after
the review gate is satisfied and the maintainer approves opening it.

---

#### The CodeRabbit CLI Review

Run from the host checkout with `--agent`, which produces structured output intended for an AI agent
rather than the interactive terminal UI:

```bash
coderabbit review --agent --committed --base origin/develop -c AGENTS.md docs/workflow.md
```

This CLI review is for committed work-branch changes against the intended
`develop` base. Fetch and verify that base first. Require a clean checkout and
ensure the explicit `-c` context files match the reviewed head, because they
are read from the working tree. Record the exact base and head. The separate
manual periodic review below is the only broad `develop`-against-`main` CLI review;
the `develop` → `main` release PR instead follows the narrow
[Release PR Review](#release-pr-review).

**Runs are slow and silent.** A review can take 10–15 minutes with no output —
it looks stuck, but it's working. Check in every 5 minutes; if nothing has
happened after 30 minutes, tell the user.

**Budget: aim for two CLI reviews per changeset or manually requested periodic
review.** This is not a hard cap. After the second review, the agent must stop
and ask before running another:

> You've used 2 CodeRabbit CLI reviews for this changeset or periodic review.
> Do you want me to run another, or proceed without one?

Never run a third without an explicit yes. Track the count and state it when
reporting results. The counter resets when a new changeset or periodic review
starts.

**After a CodeRabbit review that changed code or documentation**, go back to
cross-AI review and take it to a clean full pass before offering CodeRabbit
again. After a clean CodeRabbit result on unchanged reviewed commits, open the
authorized draft PR; otherwise obtain an owner decision before proceeding without another
CodeRabbit pass. CodeRabbit is
the scarce resource — the cross-AI loop should have caught everything cheap
first, so a CodeRabbit run finding a lot usually means the cross-AI loop was cut
short.

---

### Periodic Develop-to-Main Review

This is a manual, broad review of the accumulated `develop` changes against
`main`. It is **not** scheduled, automated, a release gate, or a replacement
for the normal review gate above. Only start it when the project owner asks.

Fetch and verify the intended base, require a clean checkout, and ensure the
shared guidance used as context matches the reviewed head:

```bash
coderabbit review --agent --committed --base origin/main -c AGENTS.md
```

The two-review target in [The CodeRabbit CLI Review](#the-coderabbit-cli-review)
also applies to each periodic review.

Initially triage the findings and report recommendations to the project owner
before creating any GitHub issues. Identify important findings, group related
ones, suggest which should become normal issues, and distinguish minor or
optional findings from intentional, irrelevant, false-positive, or unsuitable
ones. Explain the reasoning for each disposition.

Do not create issues automatically. After the owner approves the proposed
follow-up work, create normal GitHub issues using the repository's existing
labels. Do not add review-specific labels. Intentional or unwanted findings may
be accepted without an issue; record that disposition in the triage report.

---

### Release PR Review

The CodeRabbit review on a normal `develop` → `main` release PR is a separate,
narrow release-safety check. Trigger it on the PR when necessary, and only act
on findings that could make the release unsafe: application failure, failed
startup or deployment, data loss or corruption, a broken database migration, a
serious security problem, or a serious failure in a core integration listed in
the `Integrations to flag in review` row of the Project Facts table.

Non-critical findings are not release blockers. After project-owner approval,
turn them into normal future-work issues or explicitly accept them; do not
automatically open additional release PRs for them.

If a release-safety blocker requires code changes, use the normal work-branch
flow: create a fix branch from `develop`, take its PR through the review gate,
and merge it into `develop`. The draft release PR then includes the fix; repeat
the release PR review before marking it ready. Do not commit the fix directly
to `develop`, `main`, or the release PR.

---

### Close Out Finished Or Cancelled Work

After the work PR merges or the owner cancels the work, check that the task
checkout is clean and available for cleanup. Switch back to `develop` and
fast-forward it. As part of the same closeout, delete leftover branches for
this task on the server, GitHub and available clients once you have verified
the work was merged or the owner explicitly discarded it. Check squash merges
against the reviewed PR head. A PR closed without merging requires
confirmation that its work was discarded before deleting its branch.
Preserve unrelated branches and unsynchronized work. Report any cleanup that
could not be completed or verified, including failed branch deletions and cleanup
pending on disconnected clients.

After implementation and review validation, stop preview processes, verify
ownership and concurrent use, and remove the task's devcontainer and its
disposable dependency volumes. Verify the source bind and both dependency
mounts before cleanup. Use the launcher in [CONTRIBUTING.md](CONTRIBUTING.md#local-development).
Keep the retained legacy development home and live data under their existing
owner-release and recovery rules. See
[Docker cleanup at task closeout](#docker-cleanup-at-task-closeout) and
[disposable test cleanup](TESTING.md#disposable-test-cleanup).

### Branch Rules Summary

| Branch | Purpose | Direct commits? |
|---|---|---|
| `main` | Stable, released code | Never |
| `develop` | Integration branch | Never — PRs only |
| `feat/*` | New features | Yes, this is where work happens |
| `fix/*` | Bug fixes | Yes |
| `chore/*` | Maintenance, version bumps, dependencies | Yes |
| `ci/*` | CI/workflow changes | Yes |
| `docs/*` | Documentation only | Yes |

---

### Technical Docs Are Part Of The Work

Update the relevant technical guide alongside lasting behaviour changes and
link new guides from [docs/README.md](docs/README.md).
