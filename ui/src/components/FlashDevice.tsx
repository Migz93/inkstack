import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, type BoardProfile, type HardwareConnection } from '../lib/api';
import { flashFirmware, getSerial, provisionFirmware, UsbBoardMismatchError, type UsbDiagnostic, type WifiSettings } from '../lib/usbFirmware';
import {
  BOARD_HOSTNAME_HELP, BOARD_HOSTNAME_PATTERN, MAX_BOARD_HOSTNAME_LENGTH, boardServerAddress, isBoardHostname,
  MAX_WIFI_PASSWORD_BYTES, MAX_WIFI_SSID_BYTES, suggestedBoardHostname, wifiByteLength,
} from '../../../src/types/hardwareNetwork';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { HardwareProfiles, initialHardwareSelection } from './HardwareProfiles';

type WizardStep = 'hardware' | 'wifi' | 'flash';
type Stage = 'setup' | 'selecting' | 'flashing' | 'opening' | 'handshake' | 'sending' | 'verifying' | 'pending' | 'done';
const busyStages: Stage[] = ['selecting', 'flashing', 'opening', 'handshake', 'sending', 'verifying'];
type CheckInTarget = { lastSeenAt: string | null; useSavedSettings: boolean };

function defaultServer() {
  const { hostname, protocol, origin } = window.location;
  // A proxy's HTTPS hostname or an SSH tunnel's localhost address need not be
  // reachable from the board. Ask for its LAN address instead of guessing.
  return protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname) ? origin : '';
}

function wifiSettings(ssid: string, password: string, server: string, hostname: string): WifiSettings {
  if (!ssid || wifiByteLength(ssid) > MAX_WIFI_SSID_BYTES || wifiByteLength(password) > MAX_WIFI_PASSWORD_BYTES ||
      ssid.includes('\0') || password.includes('\0')) {
    throw new Error('Check the Wi-Fi network name and password.');
  }
  const address = boardServerAddress(server);
  if (!address) {
    throw new Error('Use Inkstack’s local network HTTP address. The board needs to reach it from Wi-Fi.');
  }
  if (hostname && !isBoardHostname(hostname)) throw new Error(BOARD_HOSTNAME_HELP);
  return { ssid, password, server: address, hostname: hostname ? hostname.toLowerCase() : undefined };
}

export function FlashDevice({ deviceId, deviceName, boards, connection, wakeIntervalSeconds, onConnection, onClose, restoreFocus, boardActions, boardActionBusy }: {
  deviceId: string;
  deviceName: string;
  boards: BoardProfile[];
  connection: HardwareConnection | null;
  wakeIntervalSeconds: number;
  onConnection: (connection: HardwareConnection | null) => void;
  onClose: () => void;
  restoreFocus: () => void;
  boardActions: ReactNode;
  boardActionBusy: boolean;
}) {
  const [selection, setSelection] = useState(() => initialHardwareSelection(boards, connection));
  const [step, setStep] = useState<WizardStep>('hardware');
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const board = boards.find(profile => profile.id === selection.boardId);
  const screen = board?.screens.find(profile => profile.id === selection.panelId);
  const alreadyPaired = !!connection;
  const [server, setServer] = useState(defaultServer);
  const [ssid, setSsid] = useState('');
  const [hostname, setHostname] = useState(() => connection?.requestedHostname ?? connection?.hostname
    ?? suggestedBoardHostname(deviceName));
  const [password, setPassword] = useState('');
  const [savedPasswordSsid, setSavedPasswordSsid] = useState('');
  const [useSavedPassword, setUseSavedPassword] = useState(false);
  const [defaultsLoading, setDefaultsLoading] = useState(true);
  const [defaultsUnavailable, setDefaultsUnavailable] = useState(false);
  const [stage, setStage] = useState<Stage>('setup');
  const [percentage, setPercentage] = useState(0);
  const [error, setError] = useState('');
  const [completedFlash, setCompletedFlash] = useState(false);
  const [saved, setSaved] = useState(false);
  const [usingSavedSettings, setUsingSavedSettings] = useState(false);
  const [diagnostics, setDiagnostics] = useState<string[]>([]);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');
  const logView = useRef<HTMLTextAreaElement>(null);
  const credential = useRef('');
  const checkInTarget = useRef<CheckInTarget | null>(null);
  const verification = useRef<AbortController | null>(null);
  const busy = busyStages.includes(stage);

  useEffect(() => {
    const controller = new AbortController();
    api.getHardwareSetupDefaults(AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])).then(defaults => {
      if (controller.signal.aborted) return;
      setSsid(current => defaults.ssid || current);
      setServer(current => defaults.server || current);
      setSavedPasswordSsid(defaults.hasPassword ? defaults.ssid : '');
      setUseSavedPassword(defaults.hasPassword && !!defaults.ssid);
    }).catch(() => {
      if (!controller.signal.aborted) setDefaultsUnavailable(true);
    }).finally(() => {
      if (!controller.signal.aborted) setDefaultsLoading(false);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (logView.current) logView.current.scrollTop = logView.current.scrollHeight;
  }, [diagnostics]);

  useEffect(() => () => verification.current?.abort(), []);
  useEffect(() => { stepHeading.current?.focus(); }, [step]);
  useEffect(() => {
    if (!busy || stage === 'verifying') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy, stage]);

  function log(message: string) {
    const entry = new Date().toLocaleTimeString() + ' · ' + message;
    setDiagnostics(lines => [...lines.slice(-99), entry]);
  }

  async function verifyCheckIn(target = checkInTarget.current) {
    if (!target || !board) return;
    checkInTarget.current = target;
    setUsingSavedSettings(target.useSavedSettings);
    verification.current?.abort();
    const controller = new AbortController();
    verification.current = controller;
    setStage('verifying');
    setError('');
    log('Waiting up to one minute for a new check-in over Wi-Fi.');
    let unavailable = false;
    const deadline = performance.now() + 60_000;
    while (performance.now() < deadline) {
      if (controller.signal.aborted) return;
      try {
        const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
        const connection = await api.getHardware(deviceId, AbortSignal.any([
          controller.signal, AbortSignal.timeout(Math.min(5000, remaining)),
        ]));
        if (controller.signal.aborted) return;
        onConnection(connection);
        if (unavailable) log('Inkstack status requests are working again.');
        unavailable = false;
        const seenAt = connection?.lastSeenAt ? Date.parse(connection.lastSeenAt) : NaN;
        const baseline = target.lastSeenAt ? Date.parse(target.lastSeenAt) : -Infinity;
        if (connection?.boardId === board.id && seenAt > baseline) {
          credential.current = '';
          setPassword('');
          log(target.useSavedSettings
            ? 'New board check-in received using the existing pairing.'
            : 'New board check-in received. Pairing is working.');
          setStage('done');
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
        if (!unavailable) log('Could not read device status from Inkstack. Retrying.');
        unavailable = true;
      }
      await new Promise(resolve => window.setTimeout(resolve, Math.max(0, Math.min(2000, deadline - performance.now()))));
    }
    if (controller.signal.aborted) return;
    log('No new check-in confirmed during this wait.');
    setStage('pending');
    setShowDiagnostics(true);
    setError(unavailable ? 'Inkstack could not be reached to check the board’s status. Check your browser connection and try again.'
      : target.useSavedSettings
        ? 'The board has not checked in since the flash. Press Reset and wait for USB to reconnect if you need to retry Wi-Fi setup.'
        : 'No new check-in yet. Check Wi-Fi credentials, the board’s Inkstack address, and access between the board’s network or VLAN and Inkstack.');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const serial = getSerial();
    if (!serial || !window.isSecureContext || !board || !screen || busy || defaultsLoading) return;
    setError('');
    setSaved(false);
    setUsingSavedSettings(false);
    setCopyStatus('');
    checkInTarget.current = null;
    let retained: CheckInTarget | null = null;
    let waitingForUsb = false;
    let settingsSent = false;
    let settingsRejected = false;
    const observe = ({ message, phase }: UsbDiagnostic) => {
      log(message);
      if (phase === 'rejected') settingsRejected = true;
      else if (phase === 'saved') setSaved(true);
      else if (phase) setStage(phase);
      if (phase === 'sending') settingsSent = true;
    };
    try {
      const saved = useSavedPassword && savedPasswordSsid === ssid;
      const wifi = { ...wifiSettings(ssid, saved ? '' : password, server, hostname), wakeIntervalSeconds };
      setStage('selecting');
      log('Choose the USB port for the connected board.');
      // Keep the port chooser directly inside the user's click gesture.
      const port = await serial.requestPort();
      log('USB port selected.');
      if (!completedFlash) {
        setStage('flashing');
        await flashFirmware(port, board.id, screen, setPercentage, observe, alreadyPaired ? async () => {
          // Read the last check-in before reboot, while the USB bootloader still holds the board.
          const previous = await api.getHardware(deviceId, AbortSignal.timeout(3000)).catch(() => null);
          if (previous?.boardId === board.id &&
              (previous.screenProfileId === screen.id || (previous.screenProfileId === null && board.screens.length === 1)) &&
              previous.wakeIntervalSeconds === wakeIntervalSeconds) {
            retained = { lastSeenAt: previous.lastSeenAt, useSavedSettings: true };
          }
        } : undefined);
        setCompletedFlash(true);
      }
      waitingForUsb = true;
      await provisionFirmware(port, board.id, wifi, async () => {
        waitingForUsb = false;
        const previous = await api.getHardware(deviceId);
        checkInTarget.current = { lastSeenAt: previous?.lastSeenAt ?? null, useSavedSettings: false };
        if (!credential.current) {
          credential.current = (await api.createDeviceCredential(
            deviceId, board.id, screen.id, previous?.dailyWake ? undefined : wakeIntervalSeconds,
          )).credential;
          onConnection(await api.getHardware(deviceId));
        }
        return credential.current;
      }, observe, saved ? async () => {
        waitingForUsb = false;
        return (await api.getHardwareSetupPassword(wifi.ssid)).password;
      } : undefined);
      await verifyCheckIn();
    } catch (error) {
      if (settingsSent && !settingsRejected) {
        log('USB did not confirm setup. Checking Wi-Fi before asking you to retry.');
        await verifyCheckIn();
        return;
      }
      if (waitingForUsb && retained && !settingsRejected && !(error instanceof UsbBoardMismatchError)) {
        log('USB did not reconnect after flashing. Checking for a new Wi-Fi check-in using the existing pairing.');
        await verifyCheckIn(retained);
        return;
      }
      log(settingsRejected ? 'Setup stopped because the board rejected the settings.' : 'Setup stopped before Wi-Fi settings were sent.');
      setError(error instanceof DOMException && error.name === 'NotFoundError'
        ? 'Select the board’s USB port to continue.'
        : error instanceof Error ? error.message : 'USB setup failed.');
      setShowDiagnostics(true);
      setStage('setup');
    }
  }

  function reviewWifi(event: FormEvent) {
    event.preventDefault();
    if (defaultsLoading) return;
    try {
      const savedPassword = useSavedPassword && savedPasswordSsid === ssid;
      wifiSettings(ssid, savedPassword ? '' : password, server, hostname);
      setError('');
      setStep('flash');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Check the Wi-Fi settings.');
    }
  }

  function retryWifi() {
    setStage('setup');
    setError('');
    setStep('wifi');
  }

  const supported = window.isSecureContext && !!getSerial();
  const canClose = !boardActionBusy && (!busy || stage === 'verifying');
  const stepNumber = { hardware: 1, wifi: 2, flash: 3 }[step];
  const stepTitle = step === 'hardware' ? 'Choose your hardware'
    : step === 'wifi' ? 'Review Wi-Fi settings'
      : completedFlash ? 'Connect your board' : 'Connect USB and flash';
  const status: Partial<Record<Stage, string>> = {
    selecting: 'Select the board in your browser’s USB port chooser.',
    flashing: 'Writing firmware · ' + percentage + '%',
    opening: 'Opening the board’s USB port…',
    handshake: 'Waiting for the installed Inkstack firmware to respond…',
    sending: 'Saving Wi-Fi settings on the board…',
    verifying: 'Waiting for a new check-in over Wi-Fi. This can take up to a minute.',
  };

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && canClose) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <Dialog.Content
          onOpenAutoFocus={event => { event.preventDefault(); stepHeading.current?.focus(); }}
          onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}
          onEscapeKeyDown={event => { if (!canClose) event.preventDefault(); }}
          onInteractOutside={event => event.preventDefault()}
          className="dialog-panel z-50 max-w-3xl">
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-5 py-4 short:py-1.5">
            <Dialog.Title className="text-lg font-semibold">Flash &amp; Pair</Dialog.Title>
            <Dialog.Close asChild>
              <Button type="button" variant="outline" disabled={!canClose}>{stage === 'done' ? 'Done' : stage === 'verifying' ? 'Check later' : 'Close'}</Button>
            </Dialog.Close>
          </header>
          <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-5">
            <Dialog.Description className="text-sm text-muted-foreground">Install Inkstack firmware and connect your board.</Dialog.Description>
            <div>
              <p className="text-sm text-muted-foreground">Step {stepNumber} of 3</p>
              <h3 ref={stepHeading} tabIndex={-1} className="font-semibold">{stepTitle}</h3>
            </div>
            {step === 'hardware' && <>
              <HardwareProfiles id="flash-hardware" boards={boards} selection={selection} onChange={setSelection} disabled={boardActionBusy} />
              {!supported && <div role="status" className="space-y-2 text-sm">
                <p>Open Inkstack over HTTPS or localhost in desktop Chrome or Edge to use USB flashing.</p>
                <p className="text-muted-foreground">An HTTP-only server can be accessed through an SSH tunnel to localhost. See the <a className="underline" href="https://github.com/Migz93/inkstack/blob/develop/docs/ee04-setup.md" target="_blank" rel="noreferrer">setup guide</a>.</p>
              </div>}
              <Button type="button" disabled={!supported || !screen || boardActionBusy} onClick={() => setStep('wifi')}>Continue</Button>
              {boardActions}
            </>}
            {step === 'wifi' && <form onSubmit={reviewWifi} className="space-y-4">
              {defaultsLoading && <p role="status" className="text-sm">Loading board setup defaults…</p>}
              {defaultsUnavailable && <p role="status" className="text-sm">Could not load board setup defaults. Enter the details manually.</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="flash-ssid">Wi-Fi network name</Label>
                  <Input id="flash-ssid" value={ssid} required autoComplete="off" disabled={defaultsLoading}
                      onChange={event => {
                        setSsid(event.target.value);
                        setUseSavedPassword(false);
                      }} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="flash-password">Wi-Fi password</Label>
                  <Input id="flash-password" type="password" value={useSavedPassword ? '' : password}
                    onChange={event => setPassword(event.target.value)} autoComplete="off"
                    placeholder={useSavedPassword ? 'Using saved password' : undefined}
                    disabled={defaultsLoading || useSavedPassword} />
                  {!!savedPasswordSsid && savedPasswordSsid === ssid && (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={useSavedPassword} disabled={defaultsLoading}
                        onChange={event => setUseSavedPassword(event.target.checked)} />
                      Use saved Wi-Fi password
                    </label>
                  )}
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="flash-server">Board’s Inkstack address</Label>
                <Input id="flash-server" type="url" required placeholder="http://192.168.1.10:9305"
                  value={server} disabled={defaultsLoading} onChange={event => setServer(event.target.value)} aria-describedby="flash-network-help" />
                <p id="flash-network-help" className="text-sm text-muted-foreground">Use the local HTTP address reachable from the board’s Wi-Fi. A proxy URL or localhost may only work in your browser. If the board is on a different VLAN, allow access to Inkstack’s host and port.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="flash-hostname">Board hostname</Label>
                <Input id="flash-hostname" value={hostname} onChange={event => setHostname(event.target.value)}
                  maxLength={MAX_BOARD_HOSTNAME_LENGTH} pattern={BOARD_HOSTNAME_PATTERN} autoCapitalize="none"
                  spellCheck={false} aria-describedby="flash-hostname-help" />
                <p id="flash-hostname-help" className="text-sm text-muted-foreground">
                  The name your router can show for this board. {BOARD_HOSTNAME_HELP} Leave blank to keep its saved or default name.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {!completedFlash && <Button type="button" variant="outline" onClick={() => { setError(''); setStep('hardware'); }}>Back</Button>}
                <Button type="submit" disabled={defaultsLoading}>Continue</Button>
              </div>
            </form>}
            {step === 'flash' && (stage === 'done' ? (
              <p role="status" className="text-sm">{usingSavedSettings
                ? 'The board checked in to Inkstack using its saved Wi-Fi settings.'
                : 'The board is paired and has checked in to Inkstack.'}</p>
            ) : stage === 'pending' ? (
              <div className="space-y-3 text-sm">
                <p>{usingSavedSettings ? 'Firmware was written. Inkstack has not confirmed that the existing pairing still works.'
                  : saved ? 'The board confirmed that Wi-Fi settings were saved.'
                    : 'Settings were sent over USB, but the board did not confirm that they were saved.'}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => void verifyCheckIn()}>Check connection again</Button>
                  <Button type="button" variant="outline" onClick={retryWifi}>Retry Wi-Fi setup</Button>
                </div>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-3">
                <div className="space-y-1 text-sm text-muted-foreground">
                  <p>Connect the board with a USB data cable and use a 2.4 GHz network.
                    {board?.id === 'seeed-ee04' && ' Attach its Wi-Fi antenna.'}</p>
                  {completedFlash ? <p>Firmware is already installed. Select the board’s current USB port to update Wi-Fi.</p>
                    : <p>Keep the cable connected while writing firmware.{alreadyPaired && ' Provisioning may replace this device’s pairing.'}</p>}
                </div>
                {status[stage] && <p role="status" className="text-sm">{status[stage]}</p>}
                {stage === 'flashing' && <progress aria-label="Firmware progress" max={100} value={percentage} className="block w-full" />}
                {!busy && <div className="flex flex-wrap gap-2">
                  {completedFlash
                    ? <Button type="button" variant="outline" onClick={retryWifi}>Edit Wi-Fi settings</Button>
                    : <Button type="button" variant="outline" onClick={() => { setError(''); setStep('wifi'); }}>Back</Button>}
                  <Button type="submit" className="h-auto min-h-10 max-w-full whitespace-normal text-center">
                    {completedFlash ? 'Connect USB and save Wi-Fi settings' : 'Select USB board and flash'}
                  </Button>
                </div>}
              </form>
            ))}
            {error && <div role="alert" className="space-y-2 text-sm text-destructive">
              <p>{error}</p>
              {step === 'flash' && stage === 'setup' && !completedFlash && board?.id === 'firebeetle-esp32-e' &&
                <p>If the flasher cannot connect to the bootloader, connect D5 (GPIO0) to GND, press RST and retry. Remove the jumper once the chip is detected.</p>}
              {step === 'flash' && stage === 'setup' && completedFlash && <p>Close other serial monitors. Press Reset once, wait for USB to reconnect, then retry using the current port. You do not need to flash again.</p>}
            </div>}
            {step === 'flash' && (
              <details open={showDiagnostics} onToggle={event => setShowDiagnostics(event.currentTarget.open)} className="space-y-2">
                <summary className="cursor-pointer text-sm font-medium touch-ui:py-3">Setup diagnostics</summary>
                <p className="text-xs text-muted-foreground">This log stays in this page and includes no Wi-Fi values, pairing credentials, or raw serial output.</p>
                <textarea ref={logView} aria-label="Setup diagnostic log" readOnly rows={7} value={diagnostics.join('\n') || 'Start setup to see USB and connection progress.'}
                  className="w-full rounded-md border bg-muted p-3 font-mono text-xs" />
                <Button size="sm" variant="outline" disabled={!diagnostics.length} onClick={() => {
                  navigator.clipboard.writeText(diagnostics.join('\n')).then(() => setCopyStatus('Diagnostics copied.'))
                    .catch(() => setCopyStatus('Select and copy the log above.'));
                }}>Copy diagnostics</Button>
                {copyStatus && <p role="status" className="text-xs">{copyStatus}</p>}
              </details>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
