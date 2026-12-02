import { ChevronDown } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api, type ArchivedRun, type BoardCheckIn, type HistoryTimeline, type Screen } from '../lib/api';
import { formatUptime, wakeDifference } from '../lib/hardwareStatus';
import { ImagePreviewDialog } from './ImagePreviewDialog';
import { Button } from './ui/button';

const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const statusColors = {
  success: 'bg-success/10 text-success',
  failed: 'bg-destructive/10 text-destructive',
  running: 'bg-muted text-muted-foreground',
  warning: 'bg-warning/10 text-warning',
};

function HistoryTime({ timestamp }: { timestamp: string }) {
  return <time dateTime={timestamp}>{formatDate.format(new Date(timestamp))}</time>;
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
    <HistoryRow title="Image generation" timestamp={run.startedAt} status={
      <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${statusColors[status]}`}>
        {hasWarnings ? 'With warnings' : run.status}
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
                  Open original PNG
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
  const { reportedAt, wakeCheckInAt, batteryMv, wifiRssi, uptimeSeconds, nextWakeAt, expectedWakeAt } = checkIn;
  const firstCheckInAt = wakeCheckInAt ?? reportedAt;
  return (
    <HistoryRow title="Board check-in" timestamp={reportedAt}>
      <dl className="grid gap-3 break-words sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="text-muted-foreground">Battery voltage</dt><dd>{batteryMv === null ? 'Not reported' : (batteryMv / 1000).toFixed(2) + ' V'}</dd></div>
        <div><dt className="text-muted-foreground">Wi-Fi signal</dt><dd>{wifiRssi === null ? 'Not reported' : wifiRssi + ' dBm'}</dd></div>
        <div><dt className="text-muted-foreground">Uptime at check-in</dt><dd>{uptimeSeconds === null ? 'Not reported' : formatUptime(uptimeSeconds)}</dd></div>
        {(wakeCheckInAt || expectedWakeAt) &&
          <div><dt className="text-muted-foreground">First check-in for that wake</dt><dd><HistoryTime timestamp={firstCheckInAt} /></dd></div>}
        {nextWakeAt &&
          <div><dt className="text-muted-foreground">Sleep reported</dt><dd><HistoryTime timestamp={reportedAt} /></dd></div>}
        <div><dt className="text-muted-foreground">Next expected wake</dt><dd>{nextWakeAt ? <HistoryTime timestamp={nextWakeAt} /> : 'No estimate reported'}</dd></div>
        {expectedWakeAt && <>
          <div><dt className="text-muted-foreground">Previous expected wake</dt><dd><HistoryTime timestamp={expectedWakeAt} /></dd></div>
          <div><dt className="text-muted-foreground">Difference</dt><dd>{wakeDifference(expectedWakeAt, firstCheckInAt)}</dd></div>
        </>}
      </dl>
      {expectedWakeAt && <p className="text-muted-foreground">Check-in is recorded over Wi-Fi, so the difference includes connection time.</p>}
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
    void api.getDeviceHistoryTimeline(deviceId, page, controller.signal)
      .then(result => { if (!controller.signal.aborted) setHistory(result); })
      .catch(error => {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load history.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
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
