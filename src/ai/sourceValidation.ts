import { getAllSources, getSourceById } from '../db/repos/sourcesRepo.js';
import { getProviderPlugin } from '../plugins/registry.js';
import { aiArtworkId, aiRemixId, imageRotationId } from '../types/aiImages.js';
import { artworkConfig, remixConfig, rotationConfig } from './config.js';
import { getAiConnection } from './connections.js';

export function imageDependencies(providerId: string, config: Record<string, unknown>): string[] {
  if (providerId === aiRemixId) {
    const parsed = remixConfig.safeParse(config);
    return parsed.success ? [parsed.data.imageSourceId] : [];
  }
  if (providerId === imageRotationId) {
    const parsed = rotationConfig.safeParse(config);
    if (parsed.success) {
      const { choices, events } = parsed.data;
      return choices.map(choice => choice.sourceId).concat(events.map(event => event.imageSourceId));
    }
  }
  return [];
}

export function imageSourceDependents(id: string) {
  return getAllSources().filter(source => {
    if (!getProviderPlugin(source.providerId)?.isBuiltIn) return false;
    if (imageDependencies(source.providerId, source.config).includes(id)) return true;
    if (source.providerId === imageRotationId) {
      const config = rotationConfig.safeParse(source.config);
      return config.success && config.data.events.some(event => event.calendarSourceId === id);
    }
    if (source.providerId === aiArtworkId || source.providerId === aiRemixId) {
      const config = artworkConfig.safeParse(source.config);
      return config.success && (config.data.weatherSourceId === id || config.data.calendarSourceId === id);
    }
    return false;
  });
}

function categoryError(sourceId: string | undefined, category: 'image' | 'weather' | 'calendar') {
  if (!sourceId) return;
  const source = getSourceById(sourceId);
  if (!source || source.category !== category) return 'Choose an existing ' + category + ' source';
}

function hasLoop(sourceIds: string[], ancestors: Set<string>, checked = new Set<string>()): boolean {
  for (const id of sourceIds) {
    if (ancestors.has(id)) return true;
    if (checked.has(id)) continue;
    const source = getSourceById(id);
    if (!source) continue;
    if (hasLoop(imageDependencies(source.providerId, source.config), new Set(ancestors).add(id), checked)) return true;
    checked.add(id);
  }
  return false;
}

export function validateImageSource(providerId: string, config: Record<string, unknown>, id?: string) {
  if (!getProviderPlugin(providerId)?.isBuiltIn) return { config } as const;
  if (providerId === imageRotationId) {
    const result = rotationConfig.safeParse(config);
    if (!result.success) return { error: 'Choose at least two distinct image sources, valid weights and a schedule. If using a calendar override, choose a calendar, title and image source.' } as const;
    const refs = imageDependencies(providerId, result.data);
    const error = refs.map(ref => categoryError(ref, 'image')).find(Boolean) ??
      result.data.events.map(event => categoryError(event.calendarSourceId, 'calendar')).find(Boolean);
    if (error) return { error } as const;
    if (hasLoop(refs, new Set(id ? [id] : []))) return { error: 'An image source cannot reference itself through another source' } as const;
    return { config: result.data } as const;
  }
  if (providerId === aiArtworkId || providerId === aiRemixId) {
    const input = artworkConfig.safeParse(config);
    if (!input.success) return { error: 'Choose an AI connection, a valid schedule and at least one enabled prompt' } as const;
    const { connectionId, weatherSourceId, calendarSourceId } = input.data;
    if (!getAiConnection(connectionId)) return { error: 'Choose an existing AI connection' } as const;
    const contextError = categoryError(weatherSourceId, 'weather') ?? categoryError(calendarSourceId, 'calendar');
    if (contextError) return { error: contextError } as const;
    if (providerId === aiArtworkId) return { config: input.data } as const;
    const remix = remixConfig.safeParse(config);
    if (!remix.success) return { error: 'Choose a reference image source' } as const;
    const error = categoryError(remix.data.imageSourceId, 'image');
    if (error) return { error } as const;
    if (hasLoop([remix.data.imageSourceId], new Set(id ? [id] : []))) {
      return { error: 'An image source cannot reference itself through another source' } as const;
    }
    return { config: remix.data } as const;
  }
  return { config } as const;
}
