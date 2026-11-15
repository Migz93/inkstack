import type { ProviderManifest } from '../types.js';

export function resolveProviderConfig(manifest: ProviderManifest, input: Record<string, unknown>) {
  const config = { ...input };
  for (const field of manifest.fields) {
    const value = config[field.id] ?? field.default;
    if (value === undefined || value === '') {
      if (field.required) return { error: field.label + ' is required' } as const;
      delete config[field.id];
      continue;
    }

    const valid = field.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
      : field.type === 'boolean' ? typeof value === 'boolean'
      : field.type === 'enum' ? typeof value === 'string' && field.options?.includes(value)
      : typeof value === 'string' && (!field.required || value.trim().length > 0);
    if (!valid) return { error: 'Invalid value for ' + field.label } as const;
    config[field.id] = value;
  }
  return { config } as const;
}
