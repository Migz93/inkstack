# Maintenance

## Current Housekeeping Responsibilities

| Task | When it runs | Implementation |
|---|---|---|
| Prune board check-ins | When a board reports in | [check-in records](../src/db/repos/boardCheckInsRepo.ts) |
| Save pending AI PNGs and prune expired archives | Scheduler retry and daily expiry | [AI image archive](../src/ai/imageArchive.ts) |
| Prune PNG history | After device generation | [history storage](../src/storage/history.ts) |
| Remove device files | When a device is deleted, through its generation queue | [API routes](../src/server/routes/api.ts) |
| Remove the current screen PNG and its output assignment | When a screen is deleted, through its device's generation queue | [API routes](../src/server/routes/api.ts) |
| Remove expired admin sessions | SQLite session store cleanup every 15 minutes | [session setup](../src/auth/sessions.ts) |
| Clean up a temporary PNG write after failure | When an atomic write fails | [atomic writes](../src/storage/atomicWrite.ts) |

## Data Retention

History defaults to 30 days and 100 archives per device. Settings controls both
limits. Pruning removes image archives, and database run records remain
visible. The latest published PNG lives separately under `output/` and is
replaced after a successful render.

AI Artwork and AI Photo Remix archive generated PNGs in `/config/ai-images/`.
Each connection can keep images for a number of days from generation or keep
them forever with `0`. Connection changes apply to its existing archive.
Daily cleanup removes expired archive files. Failed writes and incomplete
cleanup retry after a short delay. Startup removes temporary files left by
interrupted archive writes before retrying the pending images. It leaves the panel's published
image, display cache and usage records in place.

Upgrades from an internal AI preview older than migration 019 also archive
its cached PNGs. Those images have no connection attribution and are kept
indefinitely, as Inkstack cannot apply a connection’s retention settings to
those files.

Inkstack retains the newest 25,000 board check-ins per device, including sleep
reports. Older check-ins are removed as new ones arrive. Unpairing keeps the
device history. Deleting a device removes its check-ins.

## Adding New Maintenance Work

Document the trigger, the data affected and what survives failures or retries.
Use the device queue for work that can race generation. Keep cleanup scoped
to the affected device or output and use disposable data to verify it.

## Safety Rules

Preserve the last successful PNG after failed generation. Keep retention
separate from [backup and restore](deployment.md#backup-and-restore). Use the
[deployment recovery procedure](deployment.md#live-replacement-and-verification)
for changes that could affect persisted data.
