import { z } from 'zod';
import type { ProviderManifest, TemplateManifest, ProviderCategory } from '../types.js';

const providerCategories: ProviderCategory[] = ['weather', 'calendar', 'image', 'date_time', 'custom'];

const providerFieldSchema = z.object({
  id: z.string().min(1),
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
});

const templateSlotSchema = z.object({
  slotId: z.string().min(1),
  category: z.enum(providerCategories as [ProviderCategory, ...ProviderCategory[]]),
  min: z.number().int().min(0),
  max: z.number().int().min(1),
  label: z.string().optional(),
  description: z.string().optional(),
});

const templateSettingSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(['string', 'number', 'boolean', 'enum']),
  required: z.boolean().optional(),
  default: z.unknown().optional(),
  options: z.array(z.string()).optional(),
  group: z.string().optional(),
  description: z.string().optional(),
});

const templateManifestSchema = z.object({
  id: z.string().min(1).regex(/^[a-z0-9_]+$/),
  name: z.string().min(1),
  description: z.string(),
  version: z.string(),
  slots: z.array(templateSlotSchema),
  settings: z.array(templateSettingSchema),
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
