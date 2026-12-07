import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  aiRemixId, artworkPrompts, imageRotationId, remixPrompts, type AiConnection,
} from '../../../src/types/aiImages';
import { api, type Source } from '../lib/api';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Input } from './ui/input';

const selectClass = 'block w-full rounded-md border bg-background p-2';
type Prompt = { text: string; enabled: boolean };
type Choice = { sourceId: string; weight: number };
type EventRule = { calendarSourceId: string; title: string; imageSourceId: string };
type Cadence = { interval: number; unit: 'hour' | 'day' };

export function initialImageConfig(providerId: string): Record<string, unknown> {
  const cadence = { interval: 1, unit: 'day' };
  if (providerId === imageRotationId) {
    return { cadence, choices: [{ sourceId: '', weight: 80 }, { sourceId: '', weight: 20 }] };
  }
  return { cadence, prompts: (providerId === aiRemixId ? remixPrompts : artworkPrompts).map(text => ({ text, enabled: true })) };
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="min-w-0 space-y-2"><Label htmlFor={id}>{label}</Label>{children}</div>;
}

function SourceSelect({ id, options, value, onChange, required }: {
  id: string; options: Source[]; value: string; onChange: (value: string) => void; required?: boolean;
}) {
  return (
    <select id={id} className={selectClass} value={value} required={required} onChange={event => onChange(event.target.value)}>
      <option value="">{required ? 'Choose a source' : 'None'}</option>
      {options.map(source => <option key={source.id} value={source.id}>{source.name}{!source.enabled ? ' (paused)' : ''}</option>)}
      {value && !options.some(source => source.id === value) && <option value={value}>Unavailable source</option>}
    </select>
  );
}

function CadenceFields({ value, onChange, prefix }: { value: Cadence; onChange: (value: Cadence) => void; prefix: string }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field id={prefix + 'interval'} label="Repeat every">
        <Input id={prefix + 'interval'} type="number" min={1} max={365} required
          value={Number.isNaN(value.interval) ? '' : value.interval}
          onChange={event => onChange({ ...value, interval: event.target.valueAsNumber })} />
      </Field>
      <Field id={prefix + 'unit'} label="Schedule unit">
        <select id={prefix + 'unit'} className={selectClass} value={value.unit}
          onChange={event => onChange({ ...value, unit: event.target.value as Cadence['unit'] })}>
          <option value="hour">Hours</option><option value="day">Days</option>
        </select>
      </Field>
    </div>
  );
}

function RotationFields({ config, onChange, images, calendars, prefix }: {
  config: Record<string, unknown>; onChange: (value: Record<string, unknown>) => void;
  images: Source[]; calendars: Source[]; prefix: string;
}) {
  const choices = config.choices as Choice[];
  const events = (config.events as EventRule[] | undefined) ?? [];
  const total = choices.reduce((sum, choice) => sum + choice.weight, 0);
  function updateChoice(index: number, change: Partial<Choice>) {
    onChange({ ...config, choices: choices.map((choice, i) => i === index ? { ...choice, ...change } : choice) });
  }
  function updateRule(index: number, change: Partial<EventRule>) {
    onChange({ ...config, events: events.map((rule, i) => i === index ? { ...rule, ...change } : rule) });
  }
  return (
    <>
      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-semibold">Image choices</legend>
        {choices.map((choice, index) => {
          const id = prefix + 'choice-' + index;
          return (
            <div key={id} className="grid grid-cols-[minmax(0,1fr)_5.5rem_auto] items-end gap-2">
              <Field id={id} label={'Source ' + (index + 1)}>
                <SourceSelect id={id} options={images} value={choice.sourceId} required
                  onChange={sourceId => updateChoice(index, { sourceId })} />
              </Field>
              <Field id={id + '-weight'} label="Weight">
                <Input id={id + '-weight'} type="number" min={0} max={1000} required
                  value={Number.isNaN(choice.weight) ? '' : choice.weight}
                  onChange={event => updateChoice(index, { weight: event.target.valueAsNumber })} />
              </Field>
              <Button type="button" variant="outline" disabled={choices.length <= 2} aria-label={'Remove source ' + (index + 1)}
                onClick={() => onChange({ ...config, choices: choices.filter((_, i) => i !== index) })}>Remove</Button>
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">
          Share of selections {total > 0 ? choices.map(choice => Math.round(choice.weight * 100 / total) + '%').join(' / ') : 'requires a positive weight'}.
        </p>
        <Button type="button" variant="outline" disabled={choices.length >= 10}
          onClick={() => onChange({ ...config, choices: [...choices, { sourceId: '', weight: 10 }] })}>Add image source</Button>
      </fieldset>
      <fieldset className="space-y-3 border-t pt-3">
        <legend className="text-sm font-semibold">Calendar overrides</legend>
        {events.map((rule, index) => {
          const id = prefix + 'event-' + index;
          return (
            <div key={id} className="space-y-3 rounded-md border p-3">
              <Field id={id + '-calendar'} label="Calendar source">
                <SourceSelect id={id + '-calendar'} options={calendars} value={rule.calendarSourceId} required
                  onChange={calendarSourceId => updateRule(index, { calendarSourceId })} />
              </Field>
              <Field id={id + '-title'} label="Exact event title">
                <Input id={id + '-title'} value={rule.title} maxLength={200} required
                  onChange={event => updateRule(index, { title: event.target.value })} />
              </Field>
              <Field id={id + '-image'} label="Image source for this event">
                <SourceSelect id={id + '-image'} options={images} value={rule.imageSourceId} required
                  onChange={imageSourceId => updateRule(index, { imageSourceId })} />
              </Field>
              <Button type="button" size="sm" variant="outline" aria-label={'Remove override ' + (index + 1)}
                onClick={() => onChange({ ...config, events: events.filter((_, i) => i !== index) })}>Remove</Button>
            </div>
          );
        })}
        {events.length > 1 && <p className="text-xs text-muted-foreground">The first matching override takes priority.</p>}
        <Button type="button" variant="outline" disabled={events.length >= 30}
          onClick={() => onChange({ ...config, events: [...events, { calendarSourceId: '', title: '', imageSourceId: '' }] })}>
          Add calendar override
        </Button>
      </fieldset>
    </>
  );
}

function PromptList({ prompts, prefix, onChange }: { prompts: Prompt[]; prefix: string; onChange: (prompts: Prompt[]) => void }) {
  const moveFocus = useRef<{ row: string; direction: 'up' | 'down' } | undefined>(undefined);
  useLayoutEffect(() => {
    const moved = moveFocus.current;
    if (!moved) return;
    moveFocus.current = undefined;
    const control = document.getElementById(moved.row + '-' + moved.direction);
    const focus = control instanceof HTMLButtonElement && !control.disabled ? control : document.getElementById(moved.row);
    focus?.focus();
  }, [prompts]);

  function update(index: number, change: Partial<Prompt>) {
    onChange(prompts.map((prompt, i) => i === index ? { ...prompt, ...change } : prompt));
  }
  function move(from: number, to: number) {
    const reordered = [...prompts];
    [reordered[from], reordered[to]] = [reordered[to], reordered[from]];
    moveFocus.current = { row: prefix + 'prompt-' + to, direction: to < from ? 'up' : 'down' };
    onChange(reordered);
  }
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 text-sm font-semibold">Prompts</legend>
      {prompts.map((prompt, index) => {
        const id = prefix + 'prompt-' + index;
        return (
          <div key={id} className="space-y-2 rounded-md border p-3">
            <Field id={id} label={'Prompt ' + (index + 1)}>
              <textarea id={id} className={selectClass} rows={3} value={prompt.text} maxLength={2000} required
                onChange={event => update(index, { text: event.target.value })} />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <label className="mr-auto flex items-center gap-2 text-sm">
                <input type="checkbox" checked={prompt.enabled} aria-label={'Enable prompt ' + (index + 1)}
                  onChange={event => update(index, { enabled: event.target.checked })} />Enabled
              </label>
              <Button type="button" variant="outline" size="sm" disabled={!index} id={id + '-up'}
                aria-label={'Move prompt ' + (index + 1) + ' up'} onClick={() => move(index, index - 1)}>Up</Button>
              <Button type="button" variant="outline" size="sm" disabled={index === prompts.length - 1} id={id + '-down'}
                aria-label={'Move prompt ' + (index + 1) + ' down'} onClick={() => move(index, index + 1)}>Down</Button>
              <Button type="button" variant="outline" size="sm" disabled={prompts.length <= 1}
                aria-label={'Remove prompt ' + (index + 1)} onClick={() => onChange(prompts.filter((_, i) => i !== index))}>Remove</Button>
            </div>
          </div>
        );
      })}
      <Button type="button" variant="outline" disabled={prompts.length >= 30}
        onClick={() => onChange([...prompts, { text: '', enabled: true }])}>Add prompt</Button>
    </fieldset>
  );
}

export function AiImageSourceFields({ providerId, sourceId, config, sources, prefix, onChange }: {
  providerId: string; sourceId?: string; config: Record<string, unknown>; sources: Source[];
  prefix: string; onChange: (config: Record<string, unknown>) => void;
}) {
  const rotation = providerId === imageRotationId;
  const [connections, setConnections] = useState<AiConnection[]>();
  const [connectionError, setConnectionError] = useState('');
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [loadingConnections, setLoadingConnections] = useState(!rotation);
  useEffect(() => {
    if (rotation) return;
    const controller = new AbortController();
    setLoadingConnections(true);
    setConnectionError('');
    void api.getAiConnections(controller.signal).then(list => {
      if (!controller.signal.aborted) setConnections(list);
    }, error => {
      if (!controller.signal.aborted) setConnectionError(error instanceof Error ? error.message : 'Could not load AI connections.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingConnections(false);
    });
    return () => controller.abort();
  }, [rotation, connectionAttempt]);

  useEffect(() => {
    if (rotation || connections?.length !== 0 || loadingConnections) return;
    const refresh = () => setConnectionAttempt(attempt => attempt + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [rotation, connections, loadingConnections]);

  const images = sources.filter(source => source.category === 'image' && source.id !== sourceId);
  const calendars = sources.filter(source => source.category === 'calendar');
  const contextSource = (key: string) => typeof config[key] === 'string' ? String(config[key]) : '';
  const connectionId = contextSource('connectionId');
  return (
    <div className="space-y-4 border-t pt-4">
      {!rotation && <>
        <Field id={prefix + 'connection'} label="AI connection">
          <select id={prefix + 'connection'} className={selectClass} value={connectionId} required
            onChange={event => onChange({ ...config, connectionId: event.target.value })}>
            <option value="">Choose a connection</option>
            {connections?.map(connection => <option key={connection.id} value={connection.id}>{connection.name}</option>)}
            {connectionId && !connections?.some(connection => connection.id === connectionId) &&
              <option value={connectionId}>Unavailable connection</option>}
          </select>
          {connections?.length === 0 && <Link className="text-sm underline" to="/ai-generation"
            target="_blank" rel="noopener noreferrer">Add an AI connection (opens in a new tab)</Link>}
          {connectionError && <p role="alert" className="text-sm text-destructive">{connectionError}</p>}
          {(connectionError || connections?.length === 0 || loadingConnections) && <Button type="button" size="sm" variant="outline"
            disabled={loadingConnections} onClick={() => setConnectionAttempt(attempt => attempt + 1)}>
            {loadingConnections ? 'Loading connections…' : connectionError ? 'Retry loading connections' : 'Refresh connections'}
          </Button>}
        </Field>
        {providerId === aiRemixId && <Field id={prefix + 'reference'} label="Reference image source">
          <SourceSelect id={prefix + 'reference'} options={images} value={contextSource('imageSourceId')} required
            onChange={imageSourceId => onChange({ ...config, imageSourceId })} />
          <p className="text-xs text-muted-foreground">The selected photo is sent to your AI provider for editing.</p>
        </Field>}
      </>}
      <CadenceFields prefix={prefix} value={config.cadence as Cadence} onChange={cadence => onChange({ ...config, cadence })} />
      {rotation ? <RotationFields config={config} onChange={onChange} images={images} calendars={calendars} prefix={prefix} /> : <>
        <p className="text-xs text-muted-foreground">Image Rotation controls the schedule when it selects this source.</p>
        <PromptList prefix={prefix} prompts={config.prompts as Prompt[]} onChange={prompts => onChange({ ...config, prompts })} />
        <details className="space-y-3 border-t pt-3">
          <summary className="cursor-pointer text-sm font-semibold">Prompt inputs</summary>
          <Field id={prefix + 'weather'} label="Weather source">
            <SourceSelect id={prefix + 'weather'} options={sources.filter(source => source.category === 'weather')}
              value={contextSource('weatherSourceId')} onChange={weatherSourceId => onChange({ ...config, weatherSourceId: weatherSourceId || undefined })} />
          </Field>
          <Field id={prefix + 'calendar'} label="Calendar source">
            <SourceSelect id={prefix + 'calendar'} options={calendars} value={contextSource('calendarSourceId')}
              onChange={calendarSourceId => onChange({ ...config, calendarSourceId: calendarSourceId || undefined })} />
          </Field>
          <p className="text-xs text-muted-foreground">Use <code>{'{{weather.condition}}'}</code>, <code>{'{{weather.temperature}}'}</code> or <code>{'{{calendar.title}}'}</code> in a prompt to send that value to the provider. On an override day, the calendar title comes from the matching event.</p>
        </details>
      </>}
    </div>
  );
}
