import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import { Monitor, RotateCw, Type, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { api, type Screen, type Source, type TemplatePlugin } from '../lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { ScreenContentFields } from './ScreenContentFields';
import { ScreenEditorSection, ScreenEditorSwitch } from './ScreenEditorSection';

const selectClass = 'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm';
const tabs = [{ id: 'content', label: 'Content' }, { id: 'display', label: 'Display' }];

function positiveInteger(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function initialLinks(screen: Screen) {
  const links = new Map<string, string[]>();
  for (const { slotId, sourceId } of screen.sourceLinks ?? []) {
    const selected = links.get(slotId) ?? [];
    selected.push(sourceId);
    links.set(slotId, selected);
  }
  return Object.fromEntries(links);
}

export function ScreenEditor({ screen, templates, sources, fonts, deviceFont, onClose, onUpdated }: {
  screen: Screen;
  templates: TemplatePlugin[];
  sources: Source[];
  fonts: string[];
  deviceFont: string;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [tab, setTab] = useState('content');
  const displaySections = useId();
  const [invalidField, setInvalidField] = useState<{ id: string }>();
  const [display, setDisplay] = useState({
    name: screen.name, width: String(screen.width), height: String(screen.height),
    fontFamilyOverride: screen.fontFamilyOverride ?? '', baseBodyFontPx: String(screen.baseBodyFontPx),
    einkProcessingEnabled: screen.einkProcessingEnabled, flipOutput: screen.flipOutput, flipPreview: screen.flipPreview,
  });
  const [templateId, setTemplateId] = useState(screen.templateId);
  const [settings, setSettings] = useState(screen.templateSettings);
  const [links, setLinks] = useState(() => initialLinks(screen));
  const [linksEdited, setLinksEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const template = templates.find(item => item.id === templateId);
  const templateChanged = templateId !== screen.templateId;

  useEffect(() => {
    if (!invalidField) return;
    const input = document.getElementById(invalidField.id);
    const section = input?.closest('details');
    if (section) section.open = true;
    input?.focus();
  }, [invalidField]);

  function selectTemplate(id: string) {
    setTemplateId(id);
    setSettings(id === screen.templateId ? screen.templateSettings : {});
    setLinks(id === screen.templateId ? initialLinks(screen) : {});
    setLinksEdited(false);
  }

  async function save() {
    const width = Number(display.width);
    const height = Number(display.height);
    const baseBodyFontPx = Number(display.baseBodyFontPx);
    const invalid = [
      { id: 'edit-screen-name', valid: Boolean(display.name.trim()) },
      { id: 'edit-screen-width', valid: positiveInteger(width) },
      { id: 'edit-screen-height', valid: positiveInteger(height) },
      { id: 'edit-screen-font-size', valid: positiveInteger(baseBodyFontPx) },
    ].find(field => !field.valid);
    if (invalid) {
      setTab('display');
      setInvalidField(invalid);
      setError('Enter a screen name and positive whole numbers for dimensions and font size.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.updateScreen(screen.id, {
        ...display, width, height, baseBodyFontPx, fontFamilyOverride: display.fontFamilyOverride.trim() || null,
        templateId, templateSettings: settings,
        ...(linksEdited || templateChanged ? {
          links: Object.entries(links).flatMap(([slotId, ids]) => ids.map(sourceId => ({ slotId, sourceId }))),
        } : {}),
      });
      await onUpdated();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save the screen.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/40" />
        <Dialog.Content aria-describedby={undefined}
          onCloseAutoFocus={event => {
            event.preventDefault();
            document.getElementById('edit-screen-' + screen.id)?.focus();
          }}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border bg-card shadow-xl">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
            <Dialog.Title className="min-w-0 break-words text-lg font-semibold">Edit screen: {screen.name}</Dialog.Title>
            <Dialog.Close asChild>
              <Button size="icon" variant="ghost" aria-label="Close editor" disabled={busy}><X size={18} aria-hidden /></Button>
            </Dialog.Close>
          </div>
          <Tabs.Root value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
            <Tabs.List aria-label="Screen editor sections" className="mx-5 mt-4 flex shrink-0 flex-wrap gap-1 rounded-xl bg-muted p-1">
              {tabs.map(item => <Tabs.Trigger key={item.id} value={item.id}
                className="flex-1 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-xs">
                {item.label}
              </Tabs.Trigger>)}
            </Tabs.List>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              <fieldset disabled={busy}>
                <Tabs.Content value="content" forceMount className="space-y-5 data-[state=inactive]:hidden">
                  <div className="space-y-2 border-b pb-4">
                    <div className="space-y-2 sm:flex sm:items-center sm:gap-3 sm:space-y-0">
                      <Label className="shrink-0 font-semibold" htmlFor="screen-template">Template</Label>
                      <select id="screen-template" value={templateId} className={selectClass + ' sm:max-w-64'} onChange={event => selectTemplate(event.target.value)}>
                        {!templates.some(item => item.id === screen.templateId && item.enabled) && (
                          <option value={screen.templateId}>{templates.find(item => item.id === screen.templateId)?.name ?? screen.templateId} (unavailable)</option>
                        )}
                        {templates.filter(item => item.enabled).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                      </select>
                    </div>
                    {templateChanged && <p className="text-xs text-muted-foreground">Set the source assignments for this template before generating.</p>}
                  </div>
                  {template && <ScreenContentFields key={template.id} template={template} sources={sources} links={links}
                    settings={settings} onSettingChange={(id, value) => setSettings(current => ({ ...current, [id]: value }))}
                    onSlotChange={(id, ids) => {
                      setLinks(current => ({ ...current, [id]: ids }));
                      setLinksEdited(true);
                    }} />}
                </Tabs.Content>
                <Tabs.Content value="display" forceMount className="space-y-3 data-[state=inactive]:hidden">
                  <ScreenEditorSection name={displaySections} title="Screen" icon={Monitor}
                    summary={display.width && display.height ? `${display.width} × ${display.height} px` : 'Screen size required'}>
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <Label htmlFor="edit-screen-name">Screen name</Label>
                        <Input id="edit-screen-name" className="bg-card" value={display.name}
                          onChange={event => setDisplay({ ...display, name: event.target.value })} />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-2">
                          <Label htmlFor="edit-screen-width">Width (px)</Label>
                          <Input id="edit-screen-width" className="bg-card" type="number" min={1} value={display.width}
                            onChange={event => setDisplay({ ...display, width: event.target.value })} />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="edit-screen-height">Height (px)</Label>
                          <Input id="edit-screen-height" className="bg-card" type="number" min={1} value={display.height}
                            onChange={event => setDisplay({ ...display, height: event.target.value })} />
                        </div>
                      </div>
                    </div>
                  </ScreenEditorSection>
                  <ScreenEditorSection name={displaySections} title="Fonts" icon={Type}
                    summary={`${display.fontFamilyOverride.trim() || deviceFont} · ${display.baseBodyFontPx || '—'} px`}>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="min-w-0 space-y-2">
                        <Label htmlFor="edit-screen-font">Font family</Label>
                        <Input id="edit-screen-font" className="bg-card" list="screen-fonts" placeholder={deviceFont}
                          value={display.fontFamilyOverride}
                          onChange={event => setDisplay({ ...display, fontFamilyOverride: event.target.value })} />
                        <datalist id="screen-fonts">{fonts.map(font => <option value={font} key={font} />)}</datalist>
                      </div>
                      <div className="min-w-0 space-y-2">
                        <Label htmlFor="edit-screen-font-size">Base body font size (px)</Label>
                        <Input id="edit-screen-font-size" className="bg-card" type="number" min={1} value={display.baseBodyFontPx}
                          onChange={event => setDisplay({ ...display, baseBodyFontPx: event.target.value })} />
                      </div>
                    </div>
                  </ScreenEditorSection>
                  <ScreenEditorSection name={displaySections} title="Rotation & output" icon={RotateCw}
                    summary={`${display.flipOutput ? '180°' : '0°'} · ${display.einkProcessingEnabled ? 'Six-colour e-ink' : 'Standard output'}`}>
                    <div className="space-y-3">
                      <ScreenEditorSwitch label="Rotate image 180°" checked={display.flipOutput}
                        onChange={checked => setDisplay({ ...display, flipOutput: checked })} />
                      {display.flipOutput && <ScreenEditorSwitch label="Rotate the preview back" checked={display.flipPreview}
                        onChange={checked => setDisplay({ ...display, flipPreview: checked })} />}
                      <ScreenEditorSwitch label="Six-colour e-ink processing" checked={display.einkProcessingEnabled}
                        onChange={checked => setDisplay({ ...display, einkProcessingEnabled: checked })} />
                    </div>
                  </ScreenEditorSection>
                </Tabs.Content>
              </fieldset>
            </div>
          </Tabs.Root>
          {error && <p role="alert" className="mx-5 mb-3 text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2 border-t px-5 py-3">
            <Dialog.Close asChild><Button variant="outline" disabled={busy}>Cancel</Button></Dialog.Close>
            <Button onClick={save} disabled={busy}>{busy ? 'Working…' : 'Save screen'}</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
