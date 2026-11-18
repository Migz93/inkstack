import { FlashDevice } from './FlashDevice';
import { useEffect, useState } from 'react';
import { api, type BoardProfile, type HardwareConnection, type Screen } from '../lib/api';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Label } from './ui/label';

const downloadLabels = {
  received: 'PNG received',
  unavailable: 'Image unavailable',
  failed: 'Download failed',
};

export function DeviceHardware({ deviceId, screens }: { deviceId: string; screens: Screen[] }) {
  const [boards, setBoards] = useState<BoardProfile[]>([]);
  const [connection, setConnection] = useState<HardwareConnection | null>(null);
  const [boardId, setBoardId] = useState('');
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([api.getBoardProfiles(), api.getHardware(deviceId)]).then(([profiles, hardware]) => {
      if (!active) return;
      setBoards(profiles);
      setConnection(hardware);
      setBoardId(hardware?.boardId ?? profiles[0]?.id ?? '');
      setLoaded(true);
    }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [deviceId]);

  useEffect(() => {
    if (!loaded || busy) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      api.getHardware(deviceId, controller.signal).then(value => {
        if (!controller.signal.aborted) setConnection(value);
      }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    }, 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [deviceId, loaded, busy]);

  async function update(operation: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await operation();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update hardware settings.');
    } finally {
      setBusy(false);
    }
  }

  const board = boards.find(profile => profile.id === boardId);
  const hardwareMatchesSelection = connection && connection.boardId === boardId;
  const provisionCommand = JSON.stringify({
    server: window.location.protocol === 'http:' ? window.location.origin : 'http://INKSTACK-HOST:9305',
    ssid: '', password: '', token: credential,
  });

  return (
    <Card>
      <CardHeader><CardTitle>Hardware</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {!loaded && !error && <p>Loading hardware settings…</p>}
        {loaded && (
          <>
            <div className="space-y-2">
              <Label htmlFor="hardware-board">Board</Label>
              <select id="hardware-board" value={boardId} disabled={busy}
                className="block w-full rounded-md border bg-background p-2"
                onChange={event => { setBoardId(event.target.value); setCredential(''); }}>
                {boards.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select>
            </div>
            {board && (
              <div className="space-y-3 rounded-md border p-4">
                <div className="flex flex-wrap items-center gap-2 text-sm" aria-label="Display connection guide">
                  <div className="rounded border bg-muted px-3 py-2">
                    <div className="font-medium">{board.name}</div>
                    <div className="text-muted-foreground">{board.chip}</div>
                  </div>
                  <span aria-hidden>→</span>
                  <div className="rounded border px-3 py-2">
                    {board.connectors.join(' or ')}
                  </div>
                </div>
                <p className="text-sm">{board.setup}</p>
                <a className="text-sm underline" href={board.guideUrl} target="_blank" rel="noreferrer">
                  Board photos and wiring guide
                </a>
              </div>
            )}
            {board && <FlashDevice key={board.id} deviceId={deviceId} board={board}
              alreadyPaired={!!connection} onConnection={setConnection} />}
            <details className="space-y-3">
              <summary className="cursor-pointer text-sm">Manual USB setup</summary>
              <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !board} onClick={() => {
                if (connection && !window.confirm('Replace the credential? The previously configured board will lose access.')) return;
                void update(async () => {
                  setCredential('');
                  const { credential } = await api.createDeviceCredential(deviceId, boardId);
                  setCredential(credential);
                  setConnection(await api.getHardware(deviceId));
                });
              }}>
                {connection ? 'Replace setup credential' : 'Create setup credential'}
              </Button>
              {connection && (
                <Button variant="outline" disabled={busy} onClick={() => {
                  if (!window.confirm('Unpair this board and revoke its credential?')) return;
                  void update(async () => {
                    await api.removeHardware(deviceId);
                    setCredential('');
                    setConnection(null);
                  });
                }}>
                  Unpair board
                </Button>
              )}
            </div>
            {credential && (
              <div className="space-y-2">
                <Label htmlFor="device-provisioning">USB setup command</Label>
                <p className="text-sm text-muted-foreground">
                  Copy this one-time display of the credential. Fill in the Wi-Fi fields locally, then send the JSON line to the flashed board’s serial monitor at 115200 baud.
                </p>
                <textarea id="device-provisioning" readOnly value={provisionCommand} rows={3}
                  className="w-full rounded-md border bg-background p-2 font-mono text-sm"
                  onFocus={event => event.target.select()} />
              </div>
            )}
            </details>
            {hardwareMatchesSelection && (
              <>
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div><dt className="font-medium">Last seen</dt><dd>{connection.lastSeenAt ? new Date(connection.lastSeenAt).toLocaleString() : 'Waiting for first check-in'}</dd></div>
                  <div><dt className="font-medium">Firmware</dt><dd>{connection.firmwareVersion ?? '—'}</dd></div>
                  <div><dt className="font-medium">Wi-Fi signal</dt><dd>{connection.wifiRssi === null ? '—' : connection.wifiRssi + ' dBm'}</dd></div>
                  <div><dt className="font-medium">Battery voltage</dt><dd>{connection.batteryMv === null ? '—' : (connection.batteryMv / 1000).toFixed(2) + ' V'}</dd></div>
                </dl>
                {board?.outputs.map(output => {
                  const assignment = connection.assignments.find(item => item.outputId === output.id);
                  const selected = screens.some(screen => screen.id === assignment?.screenId) ? assignment?.screenId : '';
                  return (
                    <div key={output.id} className="space-y-2">
                      <Label htmlFor={'hardware-output-' + output.id}>{output.label} assignment</Label>
                      <select id={'hardware-output-' + output.id} value={selected ?? ''} disabled={busy}
                        className="block w-full rounded-md border bg-background p-2"
                        onChange={event => {
                          const screenId = event.target.value || null;
                          void update(async () => setConnection(await api.setHardwareAssignment(deviceId, output.id, screenId)));
                        }}>
                        <option value="">Unassigned</option>
                        {screens.map(screen => <option key={screen.id} value={screen.id}>{screen.name}</option>)}
                      </select>
                      {assignment?.status && assignment.reportedAt && (
                        <p className="text-sm">{downloadLabels[assignment.status]} · {new Date(assignment.reportedAt).toLocaleString()}</p>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
