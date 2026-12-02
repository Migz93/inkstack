import type { ProviderManifest } from '../types.js';

export function smbLogin(config: Record<string, unknown>) {
  if (typeof config.username !== 'string') return null;
  const [first, second, ...rest] = config.username.split('\\').map(part => part.trim());
  if (!first || second === '' || rest.length > 0) return null;
  const username = second ?? first;
  const domain = second === undefined
    ? (typeof config.domain === 'string' ? config.domain.trim() : '')
    : first;
  if (username.includes('\0') || domain.includes('\0')) return null;
  return { username, domain: domain || undefined };
}

export function resolveProviderConfig(manifest: ProviderManifest, input: Record<string, unknown>) {
  const config = { ...input };
  for (const field of manifest.fields) {
    const supplied = Object.hasOwn(config, field.id) ? config[field.id] : undefined;
    const value = supplied ?? field.default;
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
  if (manifest.id === 'smb_folder') {
    const login = smbLogin(config);
    if (!login) return { error: 'Enter an SMB username or use DOMAIN\\username.' } as const;
    config.username = login.username;
    if (login.domain) config.domain = login.domain;
    else delete config.domain;
  }
  return { config } as const;
}
