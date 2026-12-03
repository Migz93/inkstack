import { Zap } from 'lucide-react';
import { DeviceTabLayout } from './DeviceTabLayout';
import { useConfirmation } from './ConfirmDialog';
import { FlashDevice } from './FlashDevice';
import { HardwareProfiles, initialHardwareSelection, type HardwareSelection } from './HardwareProfiles';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type BoardProfile, type HardwareConnection, type Screen } from '../lib/api';
import { connectionStatus, OFFLINE_AFTER_MS, timeAgo } from '../lib/hardwareStatus';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Input } from './ui/input';
import { BOARD_HOSTNAME_HELP, BOARD_HOSTNAME_PATTERN, MAX_BOARD_HOSTNAME_LENGTH } from '../../../src/types/hardwareNetwork';

const downloadLabels = {
  received: 'PNG received',
  displayed: 'Image displayed',
  display_failed: 'Display refresh failed',
  unavailable: 'Image unavailable',
  failed: 'Download failed',
};

const batteryFilterLabels = {
  accepted: 'Accepted',
  out_of_range: 'Rejected · ADC pin voltage outside 1.35–2.175 V',
  unstable: 'Rejected · ADC pin readings varied too much',
};

function diagnosticVoltage(mv: number): string {
  return (mv / 1000).toFixed(3) + ' V';
}

const wakeUnits = { minutes: 60, hours: 3600, days: 86400 };
type WakeUnit = keyof typeof wakeUnits;

function wakeIntervalForm(seconds: number): { amount: string; unit: WakeUnit } {
  const unit = seconds % wakeUnits.days === 0 ? 'days' : seconds % wakeUnits.hours === 0 ? 'hours' : 'minutes';
  return { amount: String(seconds / wakeUnits[unit]), unit };
}

export function DeviceHardware({ deviceId, deviceName, screens }: { deviceId: string; deviceName: string; screens: Screen[] }) {
  const [boards, setBoards] = useState<BoardProfile[]>([]);
  const [connection, setConnection] = useState<HardwareConnection | null>(null);
  const [wake, setWake] = useState(() => wakeIntervalForm(3600));
  const [wakeMode, setWakeMode] = useState<'interval' | 'daily'>('interval');
  const [dailyWake, setDailyWake] = useState(() => ({
    time: '01:00', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  }));
  const [hostnameDraft, setHostnameDraft] = useState<string>();
  const [manualSelection, setManualSelection] = useState<HardwareSelection>();
  const [wizard, setWizard] = useState<{ connection: HardwareConnection | null; wakeIntervalSeconds: number }>();
  const [credential, setCredential] = useState('');
  const [manualError, setManualError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState(false);
  const [now, setNow] = useState(Date.now);
  const controlsBusy = busy || !!wizard;
  const wizardTrigger = useRef<HTMLButtonElement>(null);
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
    setHostnameDraft(undefined);
    setWizard(undefined);
    setConnection(null);
    setError('');
    setPollError(false);
    Promise.all([api.getBoardProfiles(), api.getHardware(deviceId)]).then(([profiles, hardware]) => {
      if (!active) return;
      setBoards(profiles);
      setConnection(hardware);
      setWake(wakeIntervalForm(hardware?.wakeIntervalSeconds ?? 3600));
      setWakeMode(hardware?.dailyWake ? 'daily' : 'interval');
      setDailyWake(hardware?.dailyWake ?? {
        time: '01:00', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      });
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
      api.getHardware(deviceId, controller.signal, 5000).then(value => {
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
  const batteryDiagnostics = connection?.batteryDiagnostics;
  const savedBoard = boards.find(profile => profile.id === connection?.boardId);
  const savedPanel = connection?.screenProfileId
    ? savedBoard?.screens.find(panel => panel.id === connection.screenProfileId)
    : savedBoard?.screens.length === 1 ? savedBoard.screens[0] : undefined;
  const selection = manualSelection ?? initialHardwareSelection(boards, connection);
  const manualBoard = boards.find(profile => profile.id === selection.boardId);
  const manualPanel = manualBoard?.screens.find(panel => panel.id === selection.panelId);
  const setupWake = connection?.wakeIntervalSeconds ?? wakeSeconds;
  const savedHostname = connection?.requestedHostname ?? connection?.hostname ?? '';
  const hostname = hostnameDraft ?? savedHostname;
  const hostnamePending = connection?.requestedHostname && connection.requestedHostname !== connection.hostname;

  function clearManualSetup() {
    setCredential('');
    setManualError('');
    setManualSelection(undefined);
  }

  function openWizard() {
    clearManualSetup();
    void update(async () => {
      setBoards(await api.getBoardProfiles());
      setWizard({ connection, wakeIntervalSeconds: setupWake });
    });
  }

  function closeWizard() {
    clearManualSetup();
    setWizard(undefined);
  }

  async function createCredential() {
    if (!manualBoard || !manualPanel) return;
    setCredential('');
    setManualError('');
    setBusy(true);
    try {
      const { credential } = await api.createDeviceCredential(
        deviceId, manualBoard.id, manualPanel.id, connection?.dailyWake ? undefined : setupWake,
      );
      setCredential(credential);
      try {
        const paired = await api.getHardware(deviceId);
        receiveConnection(paired);
        setWizard(current => current && { ...current, connection: paired });
      } catch {
        setManualError('The setup credential is ready. Inkstack could not refresh board status.');
        setPollError(true);
      }
    } finally {
      setBusy(false);
    }
  }

  async function unpairBoard() {
    await api.removeHardware(deviceId);
    receiveConnection(null);
    closeWizard();
  }

  const status = pollError ? 'Status unavailable'
    : connection ? connectionStatus(connection.lastSeenAt, now, connection.nextWakeAt) : 'No board paired';
  const provisionCommand = JSON.stringify({
    server: window.location.protocol === 'http:' ? window.location.origin : 'http://INKSTACK-HOST:9305',
    ssid: '', password: '', token: credential, wakeIntervalSeconds: setupWake,
  });

  return (
    <DeviceTabLayout title="Hardware" actions={
      <Button ref={wizardTrigger} type="button" className="gap-2" onClick={openWizard} aria-haspopup="dialog"
        disabled={!loaded || controlsBusy || (!connection && (!validWake || !boards.length))}>
        <Zap size={15} aria-hidden /> Flash
      </Button>
    }>
      {wizard && <FlashDevice deviceId={deviceId} deviceName={deviceName} boards={boards} connection={wizard.connection}
        wakeIntervalSeconds={wizard.wakeIntervalSeconds} onConnection={receiveConnection}
        onClose={closeWizard} restoreFocus={() => wizardTrigger.current?.focus()} boardActionBusy={busy} boardActions={
          <div className="space-y-4 border-t pt-4">
            {confirmationDialog}
            <details className="space-y-3" onToggle={event => {
              if (!event.currentTarget.open) clearManualSetup();
            }}>
              <summary className="cursor-pointer text-sm font-medium touch-ui:py-3">Manual USB setup</summary>
              <p className="text-sm text-muted-foreground">Pair an already flashed board using its serial monitor.</p>
              <HardwareProfiles id="manual-hardware" boards={boards} selection={selection} disabled={busy}
                onChange={value => { setManualSelection(value); setCredential(''); }} />
              {manualError && <p role="alert" className="text-sm text-destructive">{manualError}</p>}
              <Button ref={credentialButton} disabled={busy || !manualPanel || (!connection && !validWake)}
                aria-haspopup={connection ? 'dialog' : undefined} onClick={() => {
                  if (!connection) {
                    void createCredential().catch(error => setManualError(error instanceof Error ? error.message : 'Could not create a setup credential.'));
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
            {connection && <Button variant="outline" className="text-destructive hover:bg-destructive/10" disabled={busy}
              aria-haspopup="dialog" onClick={event => {
                const trigger = event.currentTarget;
                requestConfirmation({
                  title: 'Unpair board',
                  description: 'This will revoke the board’s credential and stop it from checking in.',
                  confirmLabel: 'Unpair board',
                  destructive: true,
                  onConfirm: unpairBoard,
                  restoreFocus: () => (trigger.isConnected ? trigger : wizardTrigger.current)?.focus(),
                });
              }}>Unpair board</Button>}
          </div>
        } />}
      <div className="space-y-5">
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
            {connection ? <dl className="grid gap-3 break-words text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div><dt className="text-muted-foreground">Board model</dt><dd>{savedBoard?.name ?? connection.boardId}</dd></div>
              <div><dt className="text-muted-foreground">Physical panel</dt><dd>{savedPanel
                ? savedPanel.name + ' · ' + savedPanel.width + ' × ' + savedPanel.height
                : connection.screenProfileId ?? 'Not recorded'}</dd></div>
              <div><dt className="text-muted-foreground">Firmware</dt><dd>{connection.firmwareVersion ?? 'Not reported yet'}</dd></div>
              {connection.hostname && <div><dt className="text-muted-foreground">Board hostname</dt><dd>{connection.hostname}</dd></div>}
              <div><dt className="text-muted-foreground">Last check-in</dt><dd>{connection.lastSeenAt
                ? <time dateTime={connection.lastSeenAt} title={new Date(connection.lastSeenAt).toLocaleString()}>{timeAgo(connection.lastSeenAt, now)}</time>
                : 'None yet'}</dd></div>
              {connection.wifiRssi !== null && <div><dt className="text-muted-foreground">Wi-Fi signal at check-in</dt><dd>
                <span>{connection.wifiRssi} dBm</span> · {connection.wifiRssi >= -67 ? 'Good' : connection.wifiRssi >= -75 ? 'Fair' : 'Weak'}
              </dd></div>}
              {connection.batteryMv !== null && (
                <div><dt className="text-muted-foreground">Battery</dt>
                  <dd>{(connection.batteryMv / 1000).toFixed(2)} V
                    {connection.batteryPercent == null ? '' : ' (about ' + connection.batteryPercent + '%)'}
                  </dd>
                </div>
              )}
              <div><dt className="text-muted-foreground">Next expected wake</dt><dd>{connection.nextWakeAt
                ? <><time dateTime={connection.nextWakeAt}>{new Date(connection.nextWakeAt).toLocaleString()}</time>
                  {!pollError && now - Date.parse(connection.nextWakeAt) > OFFLINE_AFTER_MS && ' · check-in overdue'}</>
                : 'No estimate reported'}</dd></div>
            </dl> : <p className="text-sm text-muted-foreground">Pair a board to send images to its display.</p>}
            {batteryDiagnostics && (
              <details className="border-t pt-3 text-sm">
                <summary className="cursor-pointer font-medium">Battery diagnostics</summary>
                <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <dt className="text-muted-foreground">Calibrated estimate</dt>
                    <dd>{diagnosticVoltage(batteryDiagnostics.calibratedMv)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Inkstack v1 estimate</dt>
                    <dd>{diagnosticVoltage(batteryDiagnostics.legacyMv)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">ADC pin range</dt>
                    <dd>
                      {diagnosticVoltage(batteryDiagnostics.adcMinMv)} to {diagnosticVoltage(batteryDiagnostics.adcMaxMv)}
                      {' (' + (batteryDiagnostics.adcMaxMv - batteryDiagnostics.adcMinMv) + ' mV spread)'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Filter result</dt>
                    <dd>{batteryFilterLabels[batteryDiagnostics.result]}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Sample check-in</dt>
                    <dd><time dateTime={batteryDiagnostics.reportedAt}>{new Date(batteryDiagnostics.reportedAt).toLocaleString()}</time></dd>
                  </div>
                </dl>
              </details>
            )}
          </section>

          <section aria-label="Device settings" className="space-y-4 rounded-md border p-4">
            <h3 className="font-medium">Device settings</h3>
            {connection?.hostname ? (
              <form className="space-y-2" onSubmit={event => {
                event.preventDefault();
                void update(async () => {
                  receiveConnection(await api.setHardwareHostname(deviceId, hostname));
                  setHostnameDraft(undefined);
                });
              }}>
                <Label htmlFor="hardware-hostname">Network hostname</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Input id="hardware-hostname" className="sm:w-64" value={hostname}
                    onChange={event => setHostnameDraft(event.target.value)} required
                    maxLength={MAX_BOARD_HOSTNAME_LENGTH} pattern={BOARD_HOSTNAME_PATTERN} autoCapitalize="none"
                    spellCheck={false} aria-describedby="hardware-hostname-help" disabled={controlsBusy} />
                  <Button type="submit" variant="outline" disabled={controlsBusy || hostname.toLowerCase() === savedHostname}>
                    Save hostname
                  </Button>
                </div>
                <p id="hardware-hostname-help" className="text-sm text-muted-foreground">{BOARD_HOSTNAME_HELP}</p>
                {hostnamePending && <p role="status" className="text-sm text-muted-foreground">
                  Waiting for the board to report {connection.requestedHostname}. The board saves the name at check-in
                  and uses it the next time it connects to Wi-Fi.
                </p>}
              </form>
            ) : connection?.lastSeenAt && <p className="text-sm text-muted-foreground">
              Update the board’s firmware to change its hostname here.
            </p>}
            {connection && <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="hardware-wake-mode">Wake schedule</Label>
              <select id="hardware-wake-mode" value={wakeMode} disabled={controlsBusy}
                className="rounded-md border bg-background p-2"
                onChange={event => setWakeMode(event.target.value as 'interval' | 'daily')}>
                <option value="interval">Fixed interval</option>
                <option value="daily">Daily at a set time</option>
              </select>
            </div>}
            {connection && wakeMode === 'daily' ? <div className="space-y-2">
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor="hardware-daily-time">Wake time</Label>
                  <Input id="hardware-daily-time" type="time" value={dailyWake.time} disabled={controlsBusy}
                    onChange={event => setDailyWake({ ...dailyWake, time: event.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="hardware-daily-zone">Time zone</Label>
                  <Input id="hardware-daily-zone" value={dailyWake.timezone} disabled={controlsBusy}
                    placeholder="Europe/London" maxLength={100}
                    onChange={event => setDailyWake({ ...dailyWake, timezone: event.target.value })} />
                </div>
                <Button type="button" variant="outline"
                  disabled={controlsBusy || !dailyWake.time || !dailyWake.timezone.trim() ||
                    (dailyWake.time === connection.dailyWake?.time && dailyWake.timezone === connection.dailyWake?.timezone)}
                  onClick={() => void update(async () => {
                    const saved = await api.setHardwareDailyWake(deviceId, dailyWake);
                    if (saved.dailyWake) setDailyWake(saved.dailyWake);
                    receiveConnection(saved);
                  })}>Save daily wake</Button>
              </div>
              <p className="text-xs text-muted-foreground">The board picks up the schedule at its next check-in. Press Reset to apply it now.</p>
            </div> : <div className="space-y-2">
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
                  disabled={controlsBusy || !validWake || (!connection.dailyWake && wakeSeconds === connection.wakeIntervalSeconds)}
                  onClick={() => void update(async () => receiveConnection(await api.setHardwareWakeInterval(deviceId, wakeSeconds)))}>
                  Save wake interval
                </Button>}
              </div>
              <p className="text-xs text-muted-foreground">
                {validWake ? 'The board sleeps between updates. Saved changes reach it at its next wake-up. Press Reset to wake it now.'
                  : 'Enter an interval between 1 minute and 30 days.'}
              </p>
            </div>}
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
        </>}
      </div>
    </DeviceTabLayout>
  );
}
