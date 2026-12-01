import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Input } from './ui/input';
import { Label } from './ui/label';

export function FontPicker({ id, label, fonts, value, defaultFont, disabled, onChange }: {
  id: string;
  label: string;
  fonts: string[];
  value: string;
  defaultFont?: string;
  disabled?: boolean;
  onChange: (font: string) => void;
}) {
  const [editingCustom, setEditingCustom] = useState(false);
  const custom = editingCustom || Boolean(value && !fonts.includes(value));
  const selected = custom ? 'custom' : value ? 'font:' + value : 'default';
  const options = [
    { value: 'default', label: defaultFont ? `Use device font (${defaultFont})` : 'Use default (sans-serif)' },
    ...fonts.map(font => ({ value: 'font:' + font, label: font })),
    { value: 'custom', label: 'Custom font…' },
  ];

  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select.Root value={selected} disabled={disabled} onValueChange={option => {
        setEditingCustom(option === 'custom');
        if (option !== 'custom') onChange(option === 'default' ? '' : option.slice('font:'.length));
      }}>
        <Select.Trigger id={id} className="flex h-10 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 touch-ui:min-h-11">
          <span className="min-w-0 truncate"><Select.Value>{custom ? value.trim() || 'Custom font…' : undefined}</Select.Value></span>
          <Select.Icon asChild><ChevronDown size={15} className="shrink-0 text-muted-foreground" aria-hidden /></Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content position="popper" align="start" sideOffset={5} collisionPadding={12}
            className="z-[60] max-h-(--radix-select-content-available-height) w-(--radix-select-trigger-width) overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg">
            <Select.Viewport className="p-1">
              {options.map(option => (
                <Select.Item key={option.value} value={option.value}
                  className="flex cursor-default items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm outline-none data-highlighted:bg-muted touch-ui:min-h-11">
                  <Select.ItemText className="min-w-0 break-words">{option.label}</Select.ItemText>
                  <Select.ItemIndicator><Check size={14} aria-hidden /></Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
      {custom && <div className="space-y-2">
        <Label htmlFor={id + '-custom'}>Custom font family</Label>
        <Input id={id + '-custom'} value={value} disabled={disabled} className="bg-card" onChange={event => onChange(event.target.value)} />
      </div>}
    </div>
  );
}
