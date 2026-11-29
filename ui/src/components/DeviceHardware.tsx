import { useConfirmation } from './ConfirmDialog';
import { FlashDevice } from './FlashDevice';
import { HardwareProfiles, initialHardwareSelection, type HardwareSelection } from './HardwareProfiles';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { api, type BoardProfile, type HardwareConnection, type Screen } from '../lib/api';
import { connectionStatus, formatUptime, timeAgo } from '../lib/hardwareStatus';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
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
  const [wake, setWake] = useState(() => wakeIntervalForm(3600));
  const [manualSelection, setManualSelection] = useState<HardwareSelection>();
  const [wizard, setWizard] = useState<{ connection: HardwareConnection | null; wakeIntervalSeconds: number }>();
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState(false);
  const [now, setNow] = useState(Date.now);
  const controlsBusy = busy || !!wizard;
  const setupButton = useRef<HTMLButtonElement>(null);
  const wizardTrigger = useRef<HTMLButtonElement>(null);
  const actionsSummary = useRef<HTMLElement>(null);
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
    setManualSelection(undefined);
    setWizard(undefined);
    setConnection(null);
    setError('');
    setPollError(false);
    Promise.all([api.getBoardProfiles(), api.getHardware(deviceId)]).then(([profiles, hardware]) => {
      if (!active) return;
      setBoards(profiles);
      setConnection(hardware);
      setWake(wakeIntervalForm(hardware?.wakeIntervalSeconds ?? 3600));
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

  const wakeSeconds = Number(wake.amount) * wakeUnits[wake.unit];
  const validWake = Number.isInteger(Number(wake.amount)) && wakeSeconds >= 60 && wakeSeconds <= 30 * wakeUnits.days;
  const savedBoard = boards.find(profile => profile.id === connection?.boardId);
  const savedPanel = connection?.screenProfileId
    ? savedBoard?.screens.find(panel => panel.id === connection.screenProfileId)
    : savedBoard?.screens.length === 1 ? savedBoard.screens[0] : undefined;
  const selection = manualSelection ?? initialHardwareSelection(boards, connection);
  const manualBoard = boards.find(profile => profile.id === selection.boardId);
  const manualPanel = manualBoard?.screens.find(panel => panel.id === selection.panelId);
  const setupWake = connection?.wakeIntervalSeconds ?? wakeSeconds;

  function openWizard(event: MouseEvent<HTMLButtonElement>) {
    wizardTrigger.current = event.currentTarget;
    setCredential('');
    setWizard({ connection, wakeIntervalSeconds: setupWake });
  }

  function restoreWizardFocus() {
    if (wizardTrigger.current?.isConnected) wizardTrigger.current.focus();
    else (setupButton.current ?? actionsSummary.current)?.focus();
  }

  function createCredential() {
    if (!manualBoard || !manualPanel) return;
    return update(async () => {
      setCredential('');
      const { credential } = await api.createDeviceCredential(deviceId, manualBoard.id, manualPanel.id, setupWake);
      setCredential(credential);
      receiveConnection(await api.getHardware(deviceId));
    });
  }

  function unpairBoard() {
    return update(async () => {
      await api.removeHardware(deviceId);
      setCredential('');
      setManualSelection(undefined);
      receiveConnection(null);
    });
  }

  const status = pollError ? 'Status unavailable'
    : connection ? connectionStatus(connection.lastSeenAt, now, connection.nextWakeAt) : 'No board paired';
  const provisionCommand = JSON.stringify({
    server: window.location.protocol === 'http:' ? window.location.origin : 'http://INKSTACK-HOST:9305',
    ssid: '', password: '', token: credential, wakeIntervalSeconds: setupWake,
  });

  return (
    <Card>
      <CardHeader><CardTitle>Hardware</CardTitle></CardHeader>
      {confirmationDialog}
      {wizard && <FlashDevice deviceId={deviceId} boards={boards} connection={wizard.connection}
        wakeIntervalSeconds={wizard.wakeIntervalSeconds} onConnection={receiveConnection}
        onClose={() => setWizard(undefined)} restoreFocus={restoreWizardFocus} />}
      <CardContent className="space-y-5">
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {!loaded && !error && <p>Loading hardware settings…</p>}
        {loaded && <>
          <section aria-label="Device connection" className="space-y-3 rounded-md border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">Board</h3>
              <span role="status" className={'rounded-full border px-3 py-1 text-xs font-medium ' +
                (status === 'Online' ? 'border-green-600/40 bg-green-600/10' : status === 'Offline' ? 'border-amber-600/40 bg-amber-600/10' : 'bg-muted')}>
                {status}
              </span>
            </div>
            {pollError && <p role="alert" className="text-sm">Could not refresh device status. Showing the last known details; retrying automatically.</p>}
            {connection ? <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div><dt className="text-muted-foreground">Board model</dt><dd>{savedBoard?.name ?? connection.boardId}</dd></div>
              <div><dt className="text-muted-foreground">Physical panel</dt><dd>{savedPanel
                ? savedPanel.name + ' · ' + savedPanel.width + ' × ' + savedPanel.height
                : connection.screenProfileId ?? 'Not recorded'}</dd></div>
              <div><dt className="text-muted-foreground">Firmware</dt><dd>{connection.firmwareVersion ?? 'Not reported yet'}</dd></div>
              <div><dt className="text-muted-foreground">Last check-in</dt><dd>{connection.lastSeenAt
                ? <time dateTime={connection.lastSeenAt} title={new Date(connection.lastSeenAt).toLocaleString()}>{timeAgo(connection.lastSeenAt, now)}</time>
                : 'None yet'}</dd></div>
              {connection.nextWakeAt && <div><dt className="text-muted-foreground">Expected wake</dt><dd>
                <time dateTime={connection.nextWakeAt}>{new Date(connection.nextWakeAt).toLocaleString()}</time>
              </dd></div>}
              {connection.wifiRssi !== null && <div><dt className="text-muted-foreground">Wi-Fi signal at check-in</dt><dd>
                <span>{connection.wifiRssi} dBm</span> · {connection.wifiRssi >= -67 ? 'Good' : connection.wifiRssi >= -75 ? 'Fair' : 'Weak'}
              </dd></div>}
              {connection.uptimeSeconds !== null && <div><dt className="text-muted-foreground">Uptime at check-in</dt><dd>{formatUptime(connection.uptimeSeconds)}</dd></div>}
              {connection.batteryMv !== null && <div><dt className="text-muted-foreground">Battery voltage</dt><dd>{(connection.batteryMv / 1000).toFixed(2)} V</dd></div>}
            </dl> : <div className="space-y-3">
              <p className="text-sm text-muted-foreground">Pair a board to send images to its display.</p>
              <Button ref={setupButton} onClick={openWizard} aria-haspopup="dialog" disabled={controlsBusy || !validWake || !boards.length}>Set up board</Button>
            </div>}
          </section>

          <section aria-label="Device settings" className="space-y-4 rounded-md border p-4">
            <h3 className="font-medium">Device settings</h3>
            <div className="space-y-2">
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
            </div>
            {!connection && <p className="text-sm text-muted-foreground">Pair a board before assigning a screen.</p>}
            {connection && <>
              {!screens.length && <p className="text-sm">Create a screen for this device before assigning an image.</p>}
              {connection.outputs.map(output => {
                const assignment = connection.assignments.find(item => item.outputId === output.id);
                const selectedScreen = screens.find(screen => screen.id === assignment?.screenId);
                return <div key={output.id} className="space-y-2 border-t pt-4">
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
            </>}
          </section>

          <details className="space-y-3 rounded-md border p-4"
            onToggle={event => {
              if (!event.currentTarget.open) {
                setCredential('');
                setManualSelection(undefined);
              }
            }}>
            <summary ref={actionsSummary} className="cursor-pointer font-medium">Board actions</summary>
            <div className="flex flex-wrap gap-2">
              {connection && <Button onClick={openWizard} aria-haspopup="dialog" disabled={controlsBusy || !boards.length}>Flash &amp; Pair</Button>}
              {connection && <Button variant="outline" disabled={controlsBusy} aria-haspopup="dialog" onClick={event => {
                const trigger = event.currentTarget;
                requestConfirmation({
                  title: 'Unpair board',
                  description: 'This will revoke the board’s credential and stop it from checking in.',
                  confirmLabel: 'Unpair board',
                  destructive: true,
                  onConfirm: unpairBoard,
                  restoreFocus: () => (trigger.isConnected ? trigger : setupButton.current)?.focus(),
                });
              }}>Unpair board</Button>}
            </div>
            <details className="space-y-3">
              <summary className="cursor-pointer text-sm font-medium">Manual USB setup</summary>
              <p className="text-sm text-muted-foreground">Pair an already flashed board using its serial monitor.</p>
              <HardwareProfiles id="manual-hardware" boards={boards} selection={selection} disabled={controlsBusy}
                onChange={value => { setManualSelection(value); setCredential(''); }} />
              <Button ref={credentialButton} disabled={controlsBusy || !manualPanel || (!connection && !validWake)}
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
              {credential && <div className="space-y-2">
                <Label htmlFor="device-provisioning">USB setup command</Label>
                <p className="text-sm text-muted-foreground">Copy this one-time display of the credential. Fill in the Wi-Fi fields locally, then send the JSON line to the flashed board’s serial monitor at 115200 baud.</p>
                <textarea id="device-provisioning" readOnly value={provisionCommand} rows={3}
                  className="w-full rounded-md border bg-background p-2 font-mono text-sm" onFocus={event => event.target.select()} />
              </div>}
            </details>
          </details>
        </>}
      </CardContent>
    </Card>
  );
}
