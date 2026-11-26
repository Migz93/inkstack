import { ChevronDown } from 'lucide-react';
import type { Source, TemplatePlugin } from '../lib/api';
import { Input } from './ui/input';
import { Label } from './ui/label';

const selectClass = 'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm';

type Slot = TemplatePlugin['slots'][number];
type Setting = TemplatePlugin['settings'][number];

function optionLabel(option: string) {
  if (/^day_\d+$/.test(option)) return option.slice(4) + ' days';
  if (option === 'h12' || option === 'h24') return option.slice(1) + '-hour';
  const words = option.replace(/[_-]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function TemplateField({ setting, value, onChange }: {
  setting: Setting;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const id = 'template-setting-' + setting.id;
  if (setting.type === 'boolean') {
    return <label className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 p-3 text-sm">
      {setting.label}<input type="checkbox" className="accent-primary" checked={value === true} onChange={event => onChange(event.target.checked)} />
    </label>;
  }
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{setting.label}</Label>
      {setting.type === 'enum' ? (
        <select id={id} className={selectClass} value={typeof value === 'string' ? value : ''}
          onChange={event => onChange(event.target.value || undefined)}>
          <option value="">Use default</option>
          {setting.options?.map(option => <option key={option} value={option}>{optionLabel(option)}</option>)}
        </select>
      ) : (
        <Input id={id} type={setting.type === 'number' ? 'number' : 'text'}
          step={setting.type === 'number' ? 'any' : undefined}
          value={typeof value === 'string' || typeof value === 'number' ? value : ''}
          onChange={event => onChange(setting.type === 'number'
            ? (event.target.value === '' ? undefined : event.target.valueAsNumber) : event.target.value)} />
      )}
    </div>
  );
}

function sourceLabel(source: Source) {
  return source.enabled ? source.name : source.name + ' (disabled)';
}

function SourceField({ slot, sources, selected, onChange }: {
  slot: Slot;
  sources: Source[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const label = slot.label || slot.slotId;
  const available = sources.filter(source => source.category === slot.category && (source.enabled || selected.includes(source.id)));
  const missing = selected.filter(id => !available.some(source => source.id === id));
  if (slot.max === 1) {
    const id = 'screen-source-' + slot.slotId;
    return (
      <div className="space-y-2">
        <Label htmlFor={id}>{label} source</Label>
        <select id={id} className={selectClass} value={selected[0] ?? ''} disabled={!available.length && !missing.length}
          onChange={event => onChange(event.target.value ? [event.target.value] : [])}>
          <option value="">{available.length || missing.length ? 'No source selected' : 'No sources available'}</option>
          {missing.map(id => <option key={id} value={id}>Unavailable source</option>)}
          {available.map(source => <option key={source.id} value={source.id}>{sourceLabel(source)}</option>)}
        </select>
      </div>
    );
  }

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">{label}</legend>
      {available.length || missing.length ? (
        <p className="text-xs text-muted-foreground">
          {slot.min > 0 ? `Choose ${slot.min}–${slot.max}` : `Optional · up to ${slot.max}`}
        </p>
      ) : <p className="text-sm text-muted-foreground">No sources available.</p>}
      {missing.map(id => (
        <label key={id} className="flex items-center justify-between gap-3 rounded-md bg-muted/40 p-2 text-sm">
          Unavailable source
          <input type="checkbox" className="accent-primary" checked onChange={() => onChange(selected.filter(value => value !== id))} />
        </label>
      ))}
      {available.map(source => {
        const checked = selected.includes(source.id);
        return (
          <label key={source.id} className="flex items-center justify-between gap-3 rounded-md bg-muted/40 p-2 text-sm">
            <span className="min-w-0 break-words">{sourceLabel(source)}</span>
            <input type="checkbox" className="accent-primary" checked={checked} disabled={!checked && selected.length >= slot.max}
              onChange={event => onChange(event.target.checked ? [...selected, source.id] : selected.filter(id => id !== source.id))} />
          </label>
        );
      })}
    </fieldset>
  );
}

function summaryValue(setting: Setting, value: unknown) {
  if (typeof value === 'boolean') return `${setting.label}: ${value ? 'On' : 'Off'}`;
  if (typeof value === 'string') return setting.type === 'enum' && value ? optionLabel(value) : value;
  return typeof value === 'number' ? String(value) : '';
}

export function ScreenContentFields({ template, sources, links, settings, onSlotChange, onSettingChange }: {
  template: TemplatePlugin;
  sources: Source[];
  links: Record<string, string[]>;
  settings: Record<string, unknown>;
  onSlotChange: (id: string, ids: string[]) => void;
  onSettingChange: (id: string, value: unknown) => void;
}) {
  const sections = template.editorSections ?? [];
  const slotsById = new Map(template.slots.map(slot => [slot.slotId, slot]));
  const fieldsById = new Map(template.settings.map(setting => [setting.id, setting]));
  const sourcesById = new Map(sources.map(source => [source.id, source]));

  function valueOf(setting: Setting) {
    return Object.prototype.hasOwnProperty.call(settings, setting.id) ? settings[setting.id] : setting.default;
  }

  function selectedFor(slotId: string) {
    return Object.prototype.hasOwnProperty.call(links, slotId) ? links[slotId] : [];
  }

  function visible(setting: Setting) {
    return setting.showWhen?.every(condition => {
      if ('slotId' in condition) {
        return selectedFor(condition.slotId).some(id => sourcesById.get(id)?.enabled);
      }
      const dependency = fieldsById.get(condition.settingId);
      return dependency !== undefined && (valueOf(dependency) ?? dependency.default) === condition.equals;
    }) ?? true;
  }

  function renderSlot(slot: Slot) {
    return <SourceField key={slot.slotId} slot={slot} sources={sources} selected={selectedFor(slot.slotId)}
      onChange={ids => onSlotChange(slot.slotId, ids)} />;
  }

  function renderSetting(setting: Setting) {
    return <TemplateField key={setting.id} setting={setting} value={valueOf(setting)}
      onChange={value => onSettingChange(setting.id, value)} />;
  }

  function slotSummary(slot: Slot) {
    const selected = selectedFor(slot.slotId);
    if (!selected.length) {
      if (!sources.some(source => source.category === slot.category && source.enabled)) return 'No sources available';
      return slot.max === 1 ? 'No source selected' : 'No sources selected';
    }
    const names = selected.map(id => {
      const source = sourcesById.get(id);
      return source ? sourceLabel(source) : 'Unavailable source';
    });
    return names.join(', ');
  }

  const placedSlots = new Set(sections.flatMap(section => section.slots ?? []));
  const placedFields = new Set(sections.flatMap(section => section.settings ?? []));
  const otherSlots = template.slots.filter(slot => !placedSlots.has(slot.slotId));
  const otherFields = template.settings.filter(setting => !placedFields.has(setting.id) && visible(setting));
  const otherGroups = [...new Set(otherFields.map(setting => setting.group || 'General'))];

  return (
    <div className="space-y-3">
      {sections.map(section => {
        const slots = (section.slots ?? []).map(id => slotsById.get(id)).filter(slot => slot !== undefined);
        const fields = (section.settings ?? []).map(id => fieldsById.get(id)).filter(field => field !== undefined).filter(visible);
        if (!slots.length && !fields.length) return null;
        const content = <div className="space-y-3">{slots.map(renderSlot)}{fields.map(renderSetting)}</div>;
        if (!section.collapsible) {
          return <section key={section.id} className="space-y-3 rounded-lg border p-3">
            <h3 className="text-sm font-semibold">{section.label}</h3>
            {content}
          </section>;
        }

        const summary = [
          ...slots.map(slotSummary),
          ...fields.filter(field => field.summarize).map(field => summaryValue(field, valueOf(field) ?? field.default)),
        ].filter(Boolean).join(' · ');
        return (
          <details key={section.id} className="group rounded-lg border">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-3 py-2 hover:bg-muted/40 focus-visible:outline focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              <span className="grid min-w-0 gap-x-3 text-sm sm:flex sm:items-baseline">
                <span className="shrink-0 font-semibold">{section.label}</span>
                {summary && <span className="truncate text-xs text-muted-foreground">{summary}</span>}
              </span>
              <ChevronDown size={16} aria-hidden className="shrink-0 text-muted-foreground group-open:rotate-180" />
            </summary>
            <div className="border-t p-3">{content}</div>
          </details>
        );
      })}
      {otherSlots.map(slot => <div key={slot.slotId} className="rounded-lg border p-3">{renderSlot(slot)}</div>)}
      {otherGroups.map(group => (
        <fieldset key={group} className="space-y-3 rounded-lg border p-3">
          <legend className="px-1 text-sm font-semibold">{group}</legend>
          {otherFields.filter(setting => (setting.group || 'General') === group).map(renderSetting)}
        </fieldset>
      ))}
    </div>
  );
}
