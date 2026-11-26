import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { api, type HistoryPage, type Screen } from '../lib/api';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';

const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const statusColors = {
  success: 'bg-success/10 text-success',
  failed: 'bg-destructive/10 text-destructive',
  running: 'bg-muted text-muted-foreground',
};

function HistoryPng({ name, src, startedAt }: { name: string; src: string; startedAt: string }) {
  const [failed, setFailed] = useState(false);

  return (
    <Dialog.Root onOpenChange={open => { if (open) setFailed(false); }}>
      <Dialog.Trigger asChild>
        <button type="button" className="min-w-0 break-words text-right font-medium underline-offset-4 hover:underline">
          {name} · PNG
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-5xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border bg-card shadow-xl">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
            <div className="min-w-0">
              <Dialog.Title className="break-words text-lg font-semibold">Preview: {name}</Dialog.Title>
              <Dialog.Description asChild>
                <time dateTime={startedAt} className="block text-sm text-muted-foreground">
                  {formatDate.format(new Date(startedAt))}
                </time>
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label="Close preview">
                <X size={18} aria-hidden />
              </Button>
            </Dialog.Close>
          </div>
          <div className="grid min-h-0 justify-items-center overflow-auto bg-muted/40 p-3">
            {failed ? (
              <p role="alert" className="p-4 text-center text-sm text-destructive">This PNG preview could not be loaded.</p>
            ) : (
              <img src={src} alt={`Archived PNG for ${name}`} onError={() => setFailed(true)}
                className="block max-h-[75dvh] max-w-full rounded-lg object-contain" />
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function HistoryRow({ deviceId, run, screenNames }: {
  deviceId: string;
  run: HistoryPage['runs'][number];
  screenNames: Map<string, string>;
}) {
  const [expanded, setExpanded] = useState(false);
  const errorId = useId();

  return (
    <li className="py-2">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <time className="text-sm tabular-nums" dateTime={run.startedAt}>
            {formatDate.format(new Date(run.startedAt))}
          </time>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${statusColors[run.status]}`}>
            {run.status}
          </span>
          {run.errorMessage && <button type="button" className="text-xs text-muted-foreground underline underline-offset-2"
            aria-expanded={expanded} aria-controls={errorId} onClick={() => setExpanded(value => !value)}>
            {expanded ? 'Hide details' : 'Details'}
          </button>}
        </div>
        {!!run.screenIds.length && (
          <div className="flex max-w-[48%] shrink-0 flex-wrap justify-end gap-x-3 gap-y-1 text-right text-sm">
            {run.screenIds.map(screenId => (
              <HistoryPng key={screenId} name={screenNames.get(screenId) ?? 'Deleted screen'}
                src={`/api/devices/${deviceId}/history/${run.archiveTimestamp}/${screenId}.png`}
                startedAt={run.startedAt} />
            ))}
          </div>
        )}
      </div>
      {run.errorMessage && (
        <p id={errorId} hidden={!expanded} className="mt-2 break-words text-sm text-destructive">{run.errorMessage}</p>
      )}
    </li>
  );
}

export function DeviceHistory({ deviceId, screens }: { deviceId: string; screens: Screen[] }) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const screenNames = new Map(screens.map(screen => [screen.id, screen.name]));

  useEffect(() => {
    const controller = new AbortController();
    void api.getDeviceHistoryPage(deviceId, page, controller.signal)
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
    // The server may clamp a page if runs disappear between requests.
    if (next === page) setRetry(value => value + 1);
    else setPage(next);
  }

  const pageCount = history ? Math.ceil(history.total / history.pageSize) : 0;

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle>Generation history</CardTitle></CardHeader>
      <CardContent aria-busy={loading}>
        {error && (
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-destructive">{error}</p>
            <Button size="sm" variant="outline" onClick={() => changePage(page)}>Retry</Button>
          </div>
        )}
        {loading && !history && <p role="status" className="text-sm text-muted-foreground">Loading history…</p>}
        {history?.total === 0 && <p className="text-sm text-muted-foreground">No generation runs yet.</p>}
        {!!history?.runs.length && (
          <ul aria-label="Generation runs" className="divide-y">
            {history.runs.map(run => <HistoryRow key={run.id} deviceId={deviceId} run={run} screenNames={screenNames} />)}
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
      </CardContent>
    </Card>
  );
}
