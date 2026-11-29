import { useConfirmation } from './ConfirmDialog';
import { FlashDevice } from './FlashDevice';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type BoardProfile, type HardwareConnection, type Screen } from '../lib/api';
import { connectionStatus, formatUptime, timeAgo } from '../lib/hardwareStatus';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Label } from './ui/label';
import { Input } from './ui/input';

const downloadLabels = {
  received: 'PNG received',
  displayed: 'Image displayed',
  display_failed: 'Display refresh failed',
  unavailable: 'Image unavailable',
  failed: 'Download failed',
};

const wakeUnits = { minutes: 60, hours: 3600, days: 86400 };
type WakeUnit = keyof typeof wakeUnits;

function wakeIntervalForm(seconds: number): { amount: string; unit: WakeUnit } {
  const unit = seconds % wakeUnits.days === 0 ? 'days' : seconds % wakeUnits.hours === 0 ? 'hours' : 'minutes';
  return { amount: String(seconds / wakeUnits[unit]), unit };
}

export function DeviceHardware({ deviceId, screens }: { deviceId: string; screens: Screen[] }) {
  const [boards, setBoards] = useState<BoardProfile[]>([]);
  const [connection, setConnection] = useState<HardwareConnection | null>(null);
  const [boardId, setBoardId] = useState('');
  const [wake, setWake] = useState(() => wakeIntervalForm(3600));
  const [screenProfileId, setScreenProfileId] = useState('');
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState(false);
  const [setupBusy, setSetupBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState(false);
  const [now, setNow] = useState(Date.now);
  const controlsBusy = busy || setupBusy;
  const credentialButton = useRef<HTMLButtonElement>(null);
  const { requestConfirmation, confirmationDialog } = useConfirmation();
  const receiveConnection = useCallback((value: HardwareConnection | null) => {
    setConnection(value);
    setPollError(false);
    setNow(Date.now());
  }, []);

  useEffect(() => {
    let active = true;
    setLoaded(false);
    setCredential('');
    setConnection(null);
    setError('');
    setPollError(false);
    Promise.all([api.getBoardProfiles(), api.getHardware(deviceId)]).then(([profiles, hardware]) => {
      if (!active) return;
      setBoards(profiles);
      setConnection(hardware);
      setWake(wakeIntervalForm(hardware?.wakeIntervalSeconds ?? 3600));
      const board = profiles.find(profile => profile.id === hardware?.boardId) ?? profiles[0];
      setBoardId(hardware?.boardId ?? board?.id ?? '');
      setScreenProfileId(hardware?.screenProfileId ?? board?.screens[0]?.id ?? '');
      setLoaded(true);
    }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [deviceId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!loaded || controlsBusy) return;
    const controller = new AbortController();
    let fetching = false;
    const timer = window.setInterval(() => {
      if (fetching) return;
      fetching = true;
      api.getHardware(deviceId, AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])).then(value => {
        if (!controller.signal.aborted) { setConnection(value); setPollError(false); }
      }).catch(() => { if (!controller.signal.aborted) setPollError(true); })
        .finally(() => { fetching = false; });
    }, 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [deviceId, loaded, controlsBusy]);

  async function update(operation: () => Promise<void>) {
    setError('');
    setBusy(true);
    try { await operation(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not update hardware settings.'); }
    finally { setBusy(false); }
  }

  function createCredential() {
    return update(async () => {
      setCredential('');
      const { credential } = await api.createDeviceCredential(deviceId, boardId, panel?.id, wakeSeconds);
      setCredential(credential);
      setConnection(await api.getHardware(deviceId));
    });
  }

  function unpairBoard() {
    return update(async () => {
      await api.removeHardware(deviceId);
      setCredential('');
      setConnection(null);
    });
  }

  const board = boards.find(profile => profile.id === boardId);
  const panel = board?.screens.find(screen => screen.id === screenProfileId) ?? board?.screens[0];
  const hardwareMatchesSelection = connection && connection.boardId === boardId;
  const wakeSeconds = Number(wake.amount) * wakeUnits[wake.unit];
  const validWake = Number.isInteger(Number(wake.amount)) && wakeSeconds >= 60 && wakeSeconds <= 30 * wakeUnits.days;
  const status = pollError ? 'Status unavailable' : connectionStatus(connection?.lastSeenAt ?? null, now, connection?.nextWakeAt);
  const provisionCommand = JSON.stringify({
    server: window.location.protocol === 'http:' ? window.location.origin : 'http://INKSTACK-HOST:9305',
    ssid: '', password: '', token: credential, wakeIntervalSeconds: wakeSeconds,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Hardware</CardTitle>
        <CardDescription>Connect a board, assign a screen, and monitor image delivery.</CardDescription>
      </CardHeader>
      {confirmationDialog}
      <CardContent className="space-y-6">
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {!loaded && !error && <p>Loading hardware settings…</p>}
        {loaded && <>
          {hardwareMatchesSelection && <section aria-label="Device connection" className="space-y-3 rounded-md border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">Connection</h3>
              <span role="status" className={'rounded-full border px-3 py-1 text-xs font-medium ' +
                (status === 'Online' ? 'border-green-600/40 bg-green-600/10' : status === 'Offline' ? 'border-amber-600/40 bg-amber-600/10' : 'bg-muted')}>
                {status}
              </span>
            </div>
            {pollError ? <p role="alert" className="text-sm">Could not refresh device status. Showing the last known details; retrying automatically.</p>
              : connection.nextWakeAt && <p className="text-sm text-muted-foreground">
                Expected wake-up <time dateTime={connection.nextWakeAt}>{new Date(connection.nextWakeAt).toLocaleString()}</time>
              </p>}
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="text-muted-foreground">Last check-in</dt><dd>{connection.lastSeenAt
                ? <time dateTime={connection.lastSeenAt} title={new Date(connection.lastSeenAt).toLocaleString()}>{timeAgo(connection.lastSeenAt, now)}</time>
                : 'None yet'}</dd></div>
              <div><dt className="text-muted-foreground">Firmware</dt><dd>{connection.firmwareVersion ?? 'Not reported yet'}</dd></div>
              <div><dt className="text-muted-foreground">Wi-Fi signal</dt><dd>{connection.wifiRssi === null ? 'Not reported yet' : <>
                <span>{connection.wifiRssi} dBm</span> · {connection.wifiRssi >= -67 ? 'Good' : connection.wifiRssi >= -75 ? 'Fair' : 'Weak'}
              </>}</dd></div>
              <div><dt className="text-muted-foreground">Uptime at last check-in</dt><dd>{connection.uptimeSeconds === null ? 'Not reported yet' : formatUptime(connection.uptimeSeconds)}</dd></div>
              {connection.batteryMv !== null && <div><dt className="text-muted-foreground">Battery voltage</dt><dd>{(connection.batteryMv / 1000).toFixed(2)} V</dd></div>}
            </dl>
          </section>}

          {hardwareMatchesSelection && <section aria-label="Image delivery" className="space-y-4">
            <div>
              <h3 className="font-medium">Image delivery</h3>
              <p className="text-sm text-muted-foreground">Assign a screen and generate its image. The board fetches it on wake-up. Press Reset to update it now.</p>
            </div>
            {!screens.length && <p className="text-sm">Create a screen for this device before assigning an image.</p>}
            {connection.outputs.map(output => {
              const assignment = connection.assignments.find(item => item.outputId === output.id);
              const selectedScreen = screens.find(screen => screen.id === assignment?.screenId);
              return <div key={output.id} className="space-y-2 rounded-md border p-4">
                <Label htmlFor={'hardware-output-' + output.id}>{output.label} assignment</Label>
                <select id={'hardware-output-' + output.id} value={selectedScreen?.id ?? ''} disabled={controlsBusy || !screens.length}
                  className="block w-full rounded-md border bg-background p-2"
                  onChange={event => {
                    const screenId = event.target.value || null;
                    void update(async () => setConnection(await api.setHardwareAssignment(deviceId, output.id, screenId)));
                  }}>
                  <option value="">Unassigned</option>
                  {screens.map(screen => <option key={screen.id} value={screen.id}>{screen.name} · {screen.width} × {screen.height}</option>)}
                </select>
                <div className="text-sm" aria-label={output.label + ' download status'}>
                  {!selectedScreen ? <p>No image assigned.</p> : assignment?.status && assignment.reportedAt ? <>
                    <p className="font-medium">{downloadLabels[assignment.status]}</p>
                    <p className="text-xs text-muted-foreground">Last report: <time dateTime={assignment.reportedAt} title={new Date(assignment.reportedAt).toLocaleString()}>{timeAgo(assignment.reportedAt, now)}</time></p>
                    {assignment.status === 'unavailable' && <p>Generate this screen’s image in Inkstack. The board will retry automatically.</p>}
                    {assignment.status === 'display_failed' && (
                      <p>Check the panel connection and use an Inkstack screen that matches the panel’s dimensions.</p>
                    )}
                    {assignment.status === 'failed' && <p>The board could not complete the download. Check network access and the generated image; it will retry automatically.</p>}
                  </> : <p>Waiting for the board to report a display update.</p>}
                </div>
              </div>;
            })}
            <p className="text-xs text-muted-foreground">
              Older firmware reports PNG received. Display firmware reports Image displayed after a refresh.
            </p>
          </section>}

          <section aria-label="Board setup" className="space-y-4 border-t pt-5">
            <h3 className="font-medium">{connection ? 'Board setup and maintenance' : 'Set up your board'}</h3>
            {!connection && <p className="text-sm text-muted-foreground">Choose your board, install Inkstack firmware, and connect it to Wi-Fi.</p>}
            <div className="space-y-2">
              <Label htmlFor="hardware-board">Board</Label>
              <select id="hardware-board" value={boardId} disabled={controlsBusy}
                className="block w-full rounded-md border bg-background p-2"
                onChange={event => {
                  setBoardId(event.target.value);
                  setScreenProfileId('');
                  setCredential('');
                }}>
                {!board && boardId && <option value={boardId}>{boardId} (firmware unavailable)</option>}
                {boards.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select>
            </div>
            {board && panel && <>
              <div className="space-y-2">
                <Label htmlFor="hardware-screen">Screen</Label>
                <select id="hardware-screen" value={panel.id} disabled={controlsBusy}
                  className="block w-full rounded-md border bg-background p-2"
                  onChange={event => { setScreenProfileId(event.target.value); setCredential(''); }}>
                  {board.screens.map(screen => <option key={screen.id} value={screen.id}>{screen.name}</option>)}
                </select>
              </div>
            </>}
            {(connection || panel) && <div className="space-y-2">
                <Label htmlFor="hardware-wake-amount">Wake every</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Input id="hardware-wake-amount" type="number" min={1} max={30 * wakeUnits.days / wakeUnits[wake.unit]}
                    disabled={controlsBusy} value={wake.amount} className="w-28"
                    onChange={event => setWake({ ...wake, amount: event.target.value })} />
                  <select aria-label="Wake interval unit" value={wake.unit} disabled={controlsBusy}
                    className="rounded-md border bg-background p-2"
                    onChange={event => setWake({ ...wake, unit: event.target.value as WakeUnit })}>
                    <option value="minutes">Minutes</option><option value="hours">Hours</option><option value="days">Days</option>
                  </select>
                  {connection && <Button type="button" variant="outline"
                    disabled={controlsBusy || !validWake || wakeSeconds === connection.wakeIntervalSeconds}
                    onClick={() => void update(async () => receiveConnection(await api.setHardwareWakeInterval(deviceId, wakeSeconds)))}>
                    Save wake interval
                  </Button>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {validWake ? 'The board sleeps between updates. Saved changes reach it at its next wake-up. Press Reset to wake it now.'
                    : 'Enter an interval between 1 minute and 30 days.'}
                </p>
              </div>}
            {board && panel && <FlashDevice key={deviceId + '/' + board.id + '/' + panel.id} deviceId={deviceId}
                board={board} screen={panel} wakeIntervalSeconds={wakeSeconds}
                alreadyPaired={!!connection} onConnection={receiveConnection}
                onBusyChange={setSetupBusy} disabled={busy || !validWake} />}
            {board && panel && <details className="space-y-3 rounded-md border p-3">
              <summary className="cursor-pointer text-sm font-medium">Display connection guide</summary>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <div className="rounded border bg-muted px-3 py-2">
                  <div className="font-medium">{board.name}</div>
                  <div className="text-muted-foreground">{board.chip}</div>
                </div>
                <span aria-hidden>→</span>
                <div className="rounded border px-3 py-2">
                  <div className="font-medium">{panel.name}</div>
                  <div className="text-muted-foreground">{panel.width} × {panel.height} · {panel.connector}</div>
                </div>
              </div>
              <p className="text-sm">{board.setup}</p>
              {board.guideUrl && <a className="text-sm underline" href={board.guideUrl} target="_blank" rel="noreferrer">
                Board photos and wiring guide
              </a>}
            </details>}
            <details className="space-y-3">
              <summary className="cursor-pointer text-sm">Manual USB setup</summary>
              <p className="text-sm text-muted-foreground">Advanced fallback for an already flashed board. Use Flash &amp; Pair or Set up Wi-Fi for guided browser setup.</p>
              <div className="flex flex-wrap gap-2">
                <Button ref={credentialButton} disabled={controlsBusy || !board || !validWake}
                  aria-haspopup={connection ? 'dialog' : undefined} onClick={() => {
                    if (!connection) {
                      void createCredential();
                      return;
                    }
                    requestConfirmation({
                      title: 'Replace setup credential',
                      description: 'The previously configured board will lose access.',
                      confirmLabel: 'Replace credential',
                      onConfirm: createCredential,
                      restoreFocus: () => credentialButton.current?.focus(),
                    });
                  }}>{connection ? 'Replace setup credential' : 'Create setup credential'}</Button>
                {connection && <Button variant="outline" disabled={controlsBusy} aria-haspopup="dialog" onClick={event => {
                  const trigger = event.currentTarget;
                  requestConfirmation({
                    title: 'Unpair board',
                    description: 'This will revoke the board’s credential and stop it from checking in.',
                    confirmLabel: 'Unpair board',
                    destructive: true,
                    onConfirm: unpairBoard,
                    restoreFocus: () => (trigger.isConnected ? trigger : credentialButton.current)?.focus(),
                  });
                }}>Unpair board</Button>}
              </div>
              {credential && <div className="space-y-2">
                <Label htmlFor="device-provisioning">USB setup command</Label>
                <p className="text-sm text-muted-foreground">Copy this one-time display of the credential. Fill in the Wi-Fi fields locally, then send the JSON line to the flashed board’s serial monitor at 115200 baud.</p>
                <textarea id="device-provisioning" readOnly value={provisionCommand} rows={3}
                  className="w-full rounded-md border bg-background p-2 font-mono text-sm" onFocus={event => event.target.select()} />
              </div>}
            </details>
          </section>
        </>}
      </CardContent>
    </Card>
  );
}
