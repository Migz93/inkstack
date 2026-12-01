# Maintenance

## Current Housekeeping Responsibilities

| Task | When it runs | Implementation |
|---|---|---|
| Prune board check-ins | When a board reports in | [check-in records](../src/db/repos/boardCheckInsRepo.ts) |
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
