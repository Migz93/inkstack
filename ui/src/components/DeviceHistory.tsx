import { ChevronDown } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api, type ArchivedRun, type BoardCheckIn, type HistoryTimeline, type Screen } from '../lib/api';
import { formatUptime, wakeDifference } from '../lib/hardwareStatus';
import { ImagePreviewDialog } from './ImagePreviewDialog';
import { Button } from './ui/button';

const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const formatTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });
const statusColors = {
  success: 'bg-success/10 text-success',
  failed: 'bg-destructive/10 text-destructive',
  running: 'bg-muted text-muted-foreground',
  warning: 'bg-warning/10 text-warning',
};

function HistoryTime({ timestamp, sameDayAs }: { timestamp: string; sameDayAs?: string }) {
  const date = new Date(timestamp);
  const formatter = sameDayAs && date.toDateString() === new Date(sameDayAs).toDateString()
    ? formatTime
    : formatDate;
  return <time dateTime={timestamp}>{formatter.format(date)}</time>;
}

function HistoryRow({ title, timestamp, status, children }: {
  title: string;
  timestamp: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li>
      <details className="group">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium">{title}</span>
            <span className="tabular-nums text-muted-foreground"><HistoryTime timestamp={timestamp} /></span>
            {status}
          </span>
          <ChevronDown size={16} aria-hidden className="shrink-0 text-muted-foreground group-open:rotate-180" />
        </summary>
        <div className="space-y-2 px-2 pb-3 text-sm">{children}</div>
      </details>
    </li>
  );
}

function GenerationRow({ run, screenNames }: { run: ArchivedRun; screenNames: Map<string, string> }) {
  const hasWarnings = run.status === 'success' && Boolean(run.errorMessage);
  const status = hasWarnings ? 'warning' : run.status;

  return (
    <HistoryRow title="Image Generation" timestamp={run.startedAt} status={
      <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${statusColors[status]}`}>
        {hasWarnings ? 'With Warnings' : run.status}
      </span>
    }>
      {run.errorMessage && <p className={`break-words ${hasWarnings ? 'text-foreground' : 'text-destructive'}`}>{run.errorMessage}</p>}
      {run.screenIds.length ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {run.screenIds.map(screenId => {
            const name = screenNames.get(screenId) ?? 'Deleted screen';
            const archive = `/api/devices/${run.deviceId}/history/${run.archiveTimestamp}/${screenId}.png`;
            return (
              <ImagePreviewDialog key={screenId} name={name}
                src={archive} rotated={run.previewRotations[screenId]}
                imageAlt={`Archived PNG for ${name}`}
                footer={<a className="inline-flex items-center underline underline-offset-4 touch-ui:min-h-11" href={archive} target="_blank" rel="noreferrer">
                  Open Original PNG
                </a>}
                description={<span className="block text-sm text-muted-foreground"><HistoryTime timestamp={run.startedAt} /></span>}
                trigger={<button type="button" className="min-w-0 break-words text-left font-medium underline underline-offset-4 touch-ui:min-h-11">
                  {name} · PNG
                </button>} />
            );
          })}
        </div>
      ) : <p className="text-muted-foreground">No archived PNGs for this run.</p>}
    </HistoryRow>
  );
}

function CheckInRow({ checkIn }: { checkIn: BoardCheckIn }) {
  const { reportedAt, wakeCheckInAt, batteryMv, batteryPercent, wifiRssi, uptimeSeconds, nextWakeAt, expectedWakeAt } = checkIn;
  const firstCheckInAt = wakeCheckInAt ?? reportedAt;
  return (
    <HistoryRow title="Board Check-In" timestamp={firstCheckInAt}>
      <div className="space-y-5 pt-3 pb-2 tabular-nums">
        <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {expectedWakeAt && (
            <div className="space-y-1">
              <dt className="text-muted-foreground">Expected Wake</dt>
              <dd className="text-base font-semibold">
                <HistoryTime timestamp={expectedWakeAt} sameDayAs={firstCheckInAt} />
              </dd>
              <dd className="text-muted-foreground capitalize">{wakeDifference(expectedWakeAt, firstCheckInAt)}</dd>
            </div>
          )}
          <div className="space-y-1">
            <dt className="text-muted-foreground">Next Expected Wake</dt>
            <dd className="text-base font-semibold">
              {nextWakeAt ? <HistoryTime timestamp={nextWakeAt} sameDayAs={firstCheckInAt} /> : 'No estimate reported'}
            </dd>
          </div>
        </dl>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-4 border-t pt-5 sm:grid-cols-3">
          <div className="space-y-1">
            <dt className="text-muted-foreground">Uptime</dt>
            <dd>{uptimeSeconds === null ? 'Not reported' : formatUptime(uptimeSeconds)}</dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Battery</dt>
            <dd>{batteryMv === null ? 'Not reported' : (batteryMv / 1000).toFixed(2) + ' V'}
              {batteryPercent == null ? '' : ' (about ' + batteryPercent + '%)'}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Wi-Fi Signal</dt>
            <dd>{wifiRssi === null ? 'Not reported' : wifiRssi + ' dBm'}</dd>
          </div>
        </dl>
      </div>
    </HistoryRow>
  );
}

export function DeviceHistory({ deviceId, screens }: { deviceId: string; screens: Screen[] }) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [history, setHistory] = useState<HistoryTimeline | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const screenNames = new Map(screens.map(screen => [screen.id, screen.name]));

  useEffect(() => {
    const controller = new AbortController();
    let refreshTimer: number | undefined;
    void api.getDeviceHistoryTimeline(deviceId, page, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setHistory(result);
        if (result.refreshAfterMs !== undefined) {
          refreshTimer = window.setTimeout(() => setRetry(value => value + 1), result.refreshAfterMs);
        }
      })
      .catch(error => {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load history.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => {
      controller.abort();
      window.clearTimeout(refreshTimer);
    };
  }, [deviceId, page, retry]);

  function changePage(next: number) {
    setError('');
    setLoading(true);
    // The server may clamp a page if history entries disappear between requests.
    if (next === page) setRetry(value => value + 1);
    else setPage(next);
  }

  const pageCount = history ? Math.ceil(history.total / history.pageSize) : 0;

  return (
    <div aria-busy={loading}>
      {error && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-destructive">{error}</p>
          <Button size="sm" variant="outline" onClick={() => changePage(page)}>Retry</Button>
        </div>
      )}
      {loading && !history && <p role="status" className="text-sm text-muted-foreground">Loading history…</p>}
      {history?.total === 0 && <p className="text-sm text-muted-foreground">No device history yet.</p>}
      {!!history?.entries.length && (
        <ul aria-label="Device history" className="divide-y">
          {history.entries.map(entry => entry.kind === 'generation'
            ? <GenerationRow key={'run-' + entry.run.id} run={entry.run} screenNames={screenNames} />
            : <CheckInRow key={'check-in-' + entry.checkIn.id} checkIn={entry.checkIn} />)}
        </ul>
      )}
      {history && pageCount > 1 && (
        <nav aria-label="History pagination" className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <p role="status" className="text-sm text-muted-foreground">Page {history.page} of {pageCount}</p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={loading || history.page === 1}
              onClick={() => changePage(history.page - 1)}>Previous</Button>
            <Button size="sm" variant="outline" disabled={loading || history.page === pageCount}
              onClick={() => changePage(history.page + 1)}>Next</Button>
          </div>
        </nav>
      )}
    </div>
  );
}
