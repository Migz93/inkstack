import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  openAIImageModels, openAiImageSizes, qualitiesForImageModel,
  type AiConnection, type ImageQuality, type OpenAiPriceCatalog,
} from '../../../src/types/aiImages';
import { api } from '../lib/api';
import { useConfirmation } from '../components/ConfirmDialog';
import { FormDialog } from '../components/FormDialog';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const perImageUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });

// Use the OpenAI Docs output calculator for Inkstack's fixed image sizes.
const grids = {
  '2': { low: 16, medium: 48, high: 96, xhigh: 0, max: 0, auto: 0 },
  '2.5': { low: 16, medium: 24, high: 48, xhigh: 64, max: 96, auto: 0 },
  '2.6': { low: 16, medium: 24, high: 48, xhigh: 64, max: 96, auto: 0 },
};
const billableMultipliers = { low: 4.2, medium: 3.3, high: 1, xhigh: 1, max: 1, auto: 1 };

function imageOutputCost(model: string, quality: ImageQuality, size: string, price?: number) {
  const family = /^gpt-image-(2(?:\.[56])?)(?:-|$)/.exec(model)?.[1] as keyof typeof grids | undefined;
  const longSide = family && grids[family][quality];
  if (!longSide || price === undefined) return;
  const [width, height] = size.split('x').map(Number);
  const shortSide = Math.round(longSide * Math.min(width, height) / Math.max(width, height));
  const tokens = Math.ceil(longSide * shortSide * (2_000_000 + width * height) / 4_000_000);
  const billable = family === '2.6' ? Math.ceil(tokens * billableMultipliers[quality]) : tokens;
  return billable * price / 1_000_000;
}

const selectClass = 'block w-full rounded-md border bg-background p-2';

function ConnectionEditor({ connection, onSaved, onClose, restoreFocus }: {
  connection?: AiConnection;
  onSaved: (connection: AiConnection) => void;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const initialFocus = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(connection?.name ?? 'OpenAI');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(connection?.model ?? openAIImageModels[0]);
  const [quality, setQuality] = useState<ImageQuality>(connection?.quality ?? 'medium');
  const [prices, setPrices] = useState<OpenAiPriceCatalog>();
  const [models, setModels] = useState<string[]>();
  const [discovering, setDiscovering] = useState(Boolean(connection));
  const [modelMessage, setModelMessage] = useState('');
  const modelRequest = useRef<AbortController | undefined>(undefined);
  const connectionId = connection?.id;
  const modelOptions = [...new Set([...(models ?? openAIImageModels), model])];
  const landscapePrice = imageOutputCost(model, quality, openAiImageSizes.landscape, prices?.imageOutputUsdPerMillion[model]);
  const squarePrice = imageOutputCost(model, quality, openAiImageSizes.square, prices?.imageOutputUsdPerMillion[model]);

  useEffect(() => {
    const controller = new AbortController();
    api.getOpenAiPrices(controller.signal).then(setPrices, () => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!connectionId) return;
    const controller = new AbortController();
    modelRequest.current = controller;
    api.getOpenAiModels('', connectionId, controller.signal).then(options => {
      if (controller.signal.aborted) return;
      setModels(options);
      if (!options.length) setModelMessage('OpenAI listed no supported image models for this key.');
    }, () => {
      if (!controller.signal.aborted) setModelMessage('Could not load models from OpenAI. You can still use the saved and bundled options.');
    }).finally(() => {
      if (!controller.signal.aborted) setDiscovering(false);
    });
  }, [connectionId]);

  useEffect(() => () => modelRequest.current?.abort(), []);

  async function discoverModels() {
    modelRequest.current?.abort();
    const controller = new AbortController();
    modelRequest.current = controller;
    setDiscovering(true);
    setModelMessage('');
    try {
      const options = await api.getOpenAiModels(apiKey, connectionId, controller.signal);
      if (controller.signal.aborted) return;
      setModels(options);
      if (!options.length) setModelMessage('OpenAI listed no supported image models for this key.');
    } catch (cause) {
      if (!controller.signal.aborted) setModelMessage(cause instanceof Error ? cause.message : 'Could not load models from OpenAI.');
    } finally {
      if (!controller.signal.aborted) setDiscovering(false);
    }
  }
  const [limit, setLimit] = useState(String(connection?.monthlyLimit ?? 30));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      onSaved(await api.saveAiConnection({ name, provider: 'openai', apiKey, model, quality, monthlyLimit: Number(limit) }, connection?.id));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the AI connection.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog title={connection ? 'Edit AI connection' : 'Add AI connection'} saving={saving} initialFocus={initialFocus}
      restoreFocus={restoreFocus} onClose={onClose}>
      <form onSubmit={save}>
        <fieldset disabled={saving} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ai-provider">Provider</Label>
            <select id="ai-provider" className={selectClass} defaultValue="openai"><option value="openai">OpenAI</option></select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-name">Connection name</Label>
            <Input id="ai-name" ref={initialFocus} value={name} onChange={event => setName(event.target.value)} required maxLength={100} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-api-key">Project API key</Label>
            <Input id="ai-api-key" type="password" value={apiKey} autoComplete="off" maxLength={1024} required={!connection}
              placeholder={connection ? 'Leave blank to keep saved key' : undefined} onChange={event => {
                modelRequest.current?.abort();
                setDiscovering(false);
                setModelMessage('');
                setModels(undefined);
                setApiKey(event.target.value);
              }} />
            <Button type="button" variant="outline" size="sm" onClick={discoverModels}
              disabled={discovering || (!connectionId && !apiKey.trim())}>
              {discovering ? 'Checking OpenAI…' : 'Refresh models from OpenAI'}
            </Button>
            {modelMessage && <p role="status" className="text-xs text-muted-foreground">{modelMessage}</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-model">Model</Label>
            <select id="ai-model" className={selectClass} value={model}
              onChange={event => {
                const chosen = event.target.value;
                setModel(chosen);
                if (!qualitiesForImageModel(chosen).includes(quality)) setQuality('medium');
              }}>
              {modelOptions.map(value => {
                const cost = imageOutputCost(value, quality, openAiImageSizes.landscape, prices?.imageOutputUsdPerMillion[value]);
                return <option key={value} value={value}>{value}{cost !== undefined ? ' · ' + perImageUsd.format(cost) : ''}</option>;
              })}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-quality">Quality</Label>
            <select id="ai-quality" className={selectClass} value={quality}
              onChange={event => setQuality(event.target.value as AiConnection['quality'])}>
              {qualitiesForImageModel(model).map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
            </select>
            <p role="status" className="text-xs text-muted-foreground">
              {landscapePrice !== undefined && squarePrice !== undefined
                ? `Estimated output per image: ${perImageUsd.format(landscapePrice)} portrait or landscape · ${perImageUsd.format(squarePrice)} square. Prompts and reference photos cost extra.`
                : quality === 'auto' ? 'Output cost varies with automatic quality.' : 'No output estimate is available for this model and quality.'}
              {prices?.source === 'bundled' && ' Using bundled rates.'}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-limit">Monthly request limit</Label>
            <Input id="ai-limit" type="number" min={0} max={10000} step={1} required value={limit}
              onChange={event => setLimit(event.target.value)} />
            <p className="text-xs text-muted-foreground">Shared by every source using this connection. Set 0 to pause new requests.</p>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit">{saving ? 'Saving…' : 'Save connection'}</Button>
          </div>
        </fieldset>
      </form>
    </FormDialog>
  );
}

export function AiGenerationPage() {
  const [connections, setConnections] = useState<AiConnection[]>();
  const [editor, setEditor] = useState<{ trigger: HTMLElement; connection?: AiConnection }>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const addButton = useRef<HTMLButtonElement>(null);
  const { confirmationDialog, requestConfirmation } = useConfirmation();

  useEffect(() => {
    const controller = new AbortController();
    api.getAiConnections(controller.signal).then(setConnections, cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load AI connections.');
    });
    return () => controller.abort();
  }, [reload]);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">AI Generation</h1>
        <Button ref={addButton} onClick={event => setEditor({ trigger: event.currentTarget })}>Add AI connection</Button>
      </header>
      {error && <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-destructive">{error}</p>
        <Button variant="outline" onClick={() => { setError(''); setReload(value => value + 1); }}>Try again</Button>
      </div>}
      {!connections && !error && <p role="status" className="text-muted-foreground">Loading connections…</p>}
      {connections?.length === 0 && <p className="text-muted-foreground">Add a connection to use AI Artwork or AI Photo Remix.</p>}
      {connections?.map(connection => (
        <Card key={connection.id}>
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="min-w-0 break-words">
              <h2 className="font-semibold">{connection.name}</h2>
              <p className="text-sm text-muted-foreground">{connection.model} · {connection.quality}</p>
              <p className="text-sm text-muted-foreground">{connection.requestsThisMonth} of {connection.monthlyLimit} requests this month (UTC)</p>
              <p className="text-sm text-muted-foreground">
                Estimated cost this month: {connection.costedRequestsThisMonth || !connection.requestsThisMonth
                  ? connection.estimatedCostUsd > 0 && connection.estimatedCostUsd < 0.01
                    ? 'less than $0.01' : usd.format(connection.estimatedCostUsd)
                  : 'unavailable'}
                {connection.costedRequestsThisMonth < connection.requestsThisMonth &&
                  ` · Cost unavailable for ${connection.requestsThisMonth - connection.costedRequestsThisMonth} of ${connection.requestsThisMonth} requests`}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={event => setEditor({ trigger: event.currentTarget, connection })}>Edit</Button>
              <Button variant="outline" onClick={event => {
                const trigger = event.currentTarget;
                requestConfirmation({
                  title: 'Remove AI connection?',
                  description: connection.name + ' will be removed from AI Generation.',
                  confirmLabel: 'Remove',
                  destructive: true,
                  restoreFocus: () => (trigger.isConnected ? trigger : addButton.current)?.focus(),
                  onConfirm: async () => {
                    await api.deleteAiConnection(connection.id);
                    setConnections(current => current?.filter(item => item.id !== connection.id));
                  },
                });
              }}>Remove</Button>
            </div>
          </CardContent>
        </Card>
      ))}
      {editor && <ConnectionEditor connection={editor.connection} onClose={() => setEditor(undefined)}
        restoreFocus={() => editor.trigger.focus()} onSaved={() => setReload(value => value + 1)} />}
      {confirmationDialog}
    </div>
  );
}
