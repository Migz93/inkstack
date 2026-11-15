import { useEffect, useState } from 'react';
import { api, type HistoryRun, type Run, type Screen } from '../lib/api';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';

interface Props {
  deviceId: string;
  screens: Screen[];
}

export function DeviceHistory({ deviceId, screens }: Props) {
  const [history, setHistory] = useState<{ runs: Run[]; images: HistoryRun[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([api.getDeviceRuns(deviceId), api.getDeviceHistory(deviceId)])
      .then(([runs, images]) => {
        if (active) setHistory({ runs, images });
      })
      .catch(error => {
        if (active) setError(error.message);
      });
    return () => { active = false; };
  }, [deviceId]);

  return (
    <Card>
      <CardHeader><CardTitle>Generation history</CardTitle></CardHeader>
      <CardContent>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {!error && !history && <p>Loading history…</p>}
        {history?.runs.length === 0 && <p>No generation runs yet.</p>}
        <ul className="divide-y">
          {history?.runs.map(run => {
            const date = new Date(run.startedAt);
            const timestamp = date.toISOString().replace(/[:.]/g, '-');
            const images = history.images.find(archive => archive.timestamp === timestamp)?.screens ?? [];

            return (
              <li key={run.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <time dateTime={run.startedAt}>{date.toLocaleString()}</time>
                  <span className="capitalize text-muted-foreground">{run.status}</span>
                </div>
                {run.errorMessage && <p className="text-sm text-destructive">{run.errorMessage}</p>}
                {images.map(screenId => (
                  <a key={screenId} className="mr-3 text-sm underline" target="_blank" rel="noreferrer"
                    href={'/api/devices/' + deviceId + '/history/' + timestamp + '/' + screenId + '.png'}>
                    {screens.find(screen => screen.id === screenId)?.name ?? 'Deleted screen'} · PNG
                  </a>
                ))}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
