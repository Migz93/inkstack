import { z } from 'zod';
import type { ProviderManifest, TemplateManifest, ProviderCategory } from '../types.js';

const providerCategories: ProviderCategory[] = ['weather', 'calendar', 'image', 'date_time', 'custom'];

const reservedFieldNames = new Set(['__proto__', 'constructor', 'prototype']);

const providerFieldSchema = z.object({
  id: z.string().min(1).refine(id => !reservedFieldNames.has(id), 'Reserved provider field ID'),
  label: z.string().min(1),
  type: z.enum(['string', 'number', 'boolean', 'enum', 'secret']),
  required: z.boolean().optional(),
  default: z.unknown().optional(),
  options: z.array(z.string()).optional(),
  description: z.string().optional(),
});

const providerManifestSchema = z.object({
  id: z.string().min(1).regex(/^[a-z0-9_]+$/),
  name: z.string().min(1),
  description: z.string(),
  version: z.string(),
  category: z.enum(providerCategories as [ProviderCategory, ...ProviderCategory[]]),
  fields: z.array(providerFieldSchema),
  connectionTest: z.boolean().optional(),
});

const templateSlotSchema = z.object({
  slotId: z.string().min(1),
  category: z.enum(providerCategories as [ProviderCategory, ...ProviderCategory[]]),
  min: z.number().int().min(0),
  max: z.number().int().min(1),
  label: z.string().optional(),
  description: z.string().optional(),
});

const templateEditorCondition = z.union([
  z.strictObject({ slotId: z.string().min(1), providerId: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional() }),
  z.strictObject({ settingId: z.string().min(1), equals: z.union([z.boolean(), z.string(), z.number()]) }),
]);

const templateSettingSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(['string', 'number', 'boolean', 'enum']),
  required: z.boolean().optional(),
  default: z.unknown().optional(),
  options: z.array(z.string()).optional(),
  group: z.string().optional(),
  description: z.string().optional(),
  showWhen: z.array(templateEditorCondition).optional(),
  summarize: z.boolean().optional(),
  fullWidth: z.boolean().optional(),
});

const templateManifestSchema = z.object({
  id: z.string().min(1).regex(/^[a-z0-9_]+$/),
  name: z.string().min(1),
  description: z.string(),
  version: z.string(),
  slots: z.array(templateSlotSchema),
  settings: z.array(templateSettingSchema),
  editorSections: z.array(z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    collapsible: z.boolean().optional(),
    icon: z.enum(['image', 'clock', 'weather', 'layout', 'calendar', 'events']).optional(),
    slots: z.array(z.string().min(1)).optional(),
    settings: z.array(z.string().min(1)).optional(),
  })).optional(),
}).superRefine((manifest, context) => {
  const slotIds = new Set(manifest.slots.map(slot => slot.slotId));
  const settingIds = new Set(manifest.settings.map(setting => setting.id));
  const sections = manifest.editorSections ?? [];
  const placements = [
    { key: 'slots', ids: sections.flatMap(section => section.slots ?? []), validIds: slotIds },
    { key: 'settings', ids: sections.flatMap(section => section.settings ?? []), validIds: settingIds },
  ];

  if (new Set(sections.map(section => section.id)).size !== sections.length) {
    context.addIssue({ code: 'custom', path: ['editorSections'], message: 'Section IDs must be unique' });
  }
  for (const { key, ids, validIds } of placements) {
    if (new Set(ids).size !== ids.length || ids.some(id => !validIds.has(id))) {
      context.addIssue({ code: 'custom', path: ['editorSections'], message: `Section ${key} must reference known IDs once each` });
    }
  }

  manifest.settings.forEach((setting, index) => {
    const invalidCondition = setting.showWhen?.some(condition => 'slotId' in condition
      ? !slotIds.has(condition.slotId)
      : !settingIds.has(condition.settingId) || condition.settingId === setting.id);
    if (invalidCondition) {
      context.addIssue({ code: 'custom', path: ['settings', index, 'showWhen'], message: 'Conditions must reference a slot or another setting' });
    }
  });
});

export function validateProviderManifest(data: unknown): { valid: true; manifest: ProviderManifest } | { valid: false; error: string } {
  const result = providerManifestSchema.safeParse(data);
  if (result.success) {
    return { valid: true, manifest: result.data as ProviderManifest };
  }
  return { valid: false, error: result.error.message };
}

export function validateTemplateManifest(data: unknown): { valid: true; manifest: TemplateManifest } | { valid: false; error: string } {
  const result = templateManifestSchema.safeParse(data);
  if (result.success) {
    return { valid: true, manifest: result.data as TemplateManifest };
  }
  return { valid: false, error: result.error.message };
}
