import { flushArchiveImage } from './imageArchive.js';
import { openAiImageCost, getOpenAiPriceCatalog } from './openaiPricing.js';
import { createHash } from 'node:crypto';
import { getSourceById } from '../db/repos/sourcesRepo.js';
import { getProviderManifest, getProviderPlugin } from '../plugins/registry.js';
import { fetchProviderData } from '../generation/providersRunner.js';
import { aiArtworkId, aiRemixId, compositeImageProviders, imageRotationId } from '../types/aiImages.js';
import type { CalendarEvent, ImageData, ImageSelectionData, PhotoSelectionRequest, Source, WeatherData } from '../types.js';
import { artworkConfig, remixConfig, rotationConfig, type Cadence, type GeneratedConfig, type RotationConfig } from './config.js';
import { getAiConnection, readAiApiKey } from './connections.js';
import { claimImage, recordImageCost, fallbackImage, finishImage, hasAvailableRequests, imageState, matchLayoutSuffix, previousPromptIndex, recordPreparationError, releaseRejectedCredential, type ImageKey } from './imageState.js';
import { ImageRequestError, prepareReference, requestOpenAiImage } from './openaiImages.js';

export type PhotoResult = ImageData | ImageSelectionData;

const imageProviders = { openai: requestOpenAiImage };
type DispatchGuard = () => string | undefined;
type ReadPaidImage = () => ImageData | undefined;
const preparing = new Map<string, { result: Promise<{ png: Buffer; readPaidImage?: ReadPaidImage }>; guards: Set<DispatchGuard> }>();
const assignmentConflict = 'The screen or generation job changed during image preparation';
const scheduleConflict = 'The image schedule changed during preparation. Generate again.';
const keyOpenError = "Could not open the AI connection’s saved key";

interface RotationWindow {
  key: string;
  event?: CalendarEvent;
}

interface ResolveOptions {
  rootId: string;
  selection: PhotoSelectionRequest;
  now: Date;
  timezone: string | undefined;
  visited: ReadonlyMap<string, Source>;
  window?: RotationWindow;
  work?: AbortSignal;
  needsPhoto?: boolean;
  manual?: boolean;
  deferUpcoming?: (prepare: () => Promise<void>) => void;
  referenceSources?: Map<string, Source>;
  contextSources: Map<string, Source>;
  renderCalendarDeadline?: AbortSignal;
  requirePrepared?: boolean;
  keepFailedOverride?: boolean;
  readinessOnly?: boolean;
  dispatchClock?: () => Date;
  dispatchConflict?: DispatchGuard;
  onPaidImage?: (read: ReadPaidImage) => void;
}

export function isCompositeSource(source: Source) {
  return compositeImageProviders.includes(source.providerId) && !!getProviderPlugin(source.providerId)?.isBuiltIn;
}

export function photoSelection(screen: { id: string; width: number; height: number; templateSettings: Record<string, unknown> }): PhotoSelectionRequest {
  return {
    screenId: screen.id,
    orientation: screen.width === screen.height ? 'square' : screen.width > screen.height ? 'landscape' : 'portrait',
    mode: screen.templateSettings.photoLayout === 'match_screen' ? 'match_screen' : 'smart',
  };
}

export function asPhotos(value: unknown): PhotoResult | undefined {
  if (!value || Array.isArray(value) || typeof value !== 'object') return;
  if ('photos' in value && Array.isArray(value.photos)) return value.photos.length ? value as ImageSelectionData : undefined;
  if ('imageLocalPath' in value || 'imageDataUrl' in value) return value as ImageData;
}

function available(id: string, category: Source['category']) {
  const source = getSourceById(id);
  if (source?.enabled && source.category === category && getProviderManifest(source.providerId) &&
    getProviderPlugin(source.providerId)?.enabled) return source;
}

function fraction(value: string) {
  return createHash('sha256').update(value).digest().readUInt32BE(0) / 2 ** 32;
}

function localDay(now: Date, timezone?: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now);
  return ['year', 'month', 'day'].map(part => parts.find(item => item.type === part)?.value).join('-');
}

function nextDay(day: string) {
  return new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
}

function windowKey(cadence: Cadence, now: Date, timezone?: string) {
  const step = cadence.unit === 'hour' ? now.getTime() / 3_600_000 : Date.parse(localDay(now, timezone)) / 86_400_000;
  return cadence.unit + ':' + cadence.interval + ':' + Math.floor(step / cadence.interval);
}

type ContextResult = Awaited<ReturnType<typeof fetchProviderData>>;
interface CachedContext {
  source: Source;
  expires: number;
  lastSuccess: number;
  data: ContextResult;
  pending: Promise<ContextResult>;
}

const contextCache = new Map<string, CachedContext>();
const contextTimeoutMs = 30_000;
const photoReadTimeoutMs = 60_000;

function contextData(id: string, category: 'calendar' | 'weather', dependencies: Map<string, Source>, cachedOnly = false) {
  const source = available(id, category);
  if (!source) {
    contextCache.delete(id);
    return Promise.resolve(null);
  }
  if (!dependencies.has(id)) dependencies.set(id, source);
  const previous = contextCache.get(id);
  const cached = previous && sameSource(previous.source, source) ? previous : undefined;
  const now = Date.now();
  const staleLimit = category === 'calendar' ? 24 * 60 * 60_000 : 30 * 60_000;
  const retained = cached && now - cached.lastSuccess <= staleLimit ? cached : undefined;
  if (cachedOnly) return Promise.resolve(retained?.data ?? null);
  if (cached && cached.expires > now) {
    return cached.pending.then(() => Date.now() - cached.lastSuccess <= staleLimit ? cached.data : null);
  }
  if (!previous && contextCache.size >= 128) contextCache.delete(contextCache.keys().next().value!);
  const signal = AbortSignal.timeout(contextTimeoutMs);
  const request = waitForProvider(fetchProviderData(source, { signal }), signal);
  const entry: CachedContext = {
    source,
    expires: now + 300_000,
    lastSuccess: retained?.lastSuccess ?? 0,
    data: retained?.data ?? null,
    pending: request.catch(() => null).then(data => {
      if (data !== null) {
        entry.data = data;
        entry.lastSuccess = Date.now();
      } else {
        entry.expires = Date.now() + 60_000;
      }
      return Date.now() - entry.lastSuccess <= staleLimit ? entry.data : null;
    }),
  };
  contextCache.set(id, entry);
  return entry.pending;
}

function waitForProvider<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function photoReadSignal(work?: AbortSignal) {
  const deadline = AbortSignal.timeout(photoReadTimeoutMs);
  return work ? AbortSignal.any([work, deadline]) : deadline;
}

function eventDay(event: CalendarEvent, timezone?: string) {
  if (event.allDay) return event.start.slice(0, 10);
  const instant = new Date(event.start);
  if (Number.isFinite(instant.getTime())) return localDay(instant, timezone);
}

async function eventWindow(rule: RotationConfig['events'][number], day: string, options: ResolveOptions) {
  let data: ContextResult;
  if (options.work) {
    options.work.throwIfAborted();
    data = await waitForProvider(contextData(rule.calendarSourceId, 'calendar', options.contextSources), options.work);
  } else {
    data = await contextData(rule.calendarSourceId, 'calendar', options.contextSources, true);
    if (!data && options.renderCalendarDeadline && !options.renderCalendarDeadline.aborted) {
      data = await waitForProvider(contextData(rule.calendarSourceId, 'calendar', options.contextSources), options.renderCalendarDeadline)
        .catch(() => null);
    }
  }
  const title = rule.title.toLowerCase();
  const event = Array.isArray(data) && data.find(item =>
    item.title.trim().toLowerCase() === title && eventDay(item, options.timezone) === day);
  return event ? { event, key: 'event:' + JSON.stringify([rule.calendarSourceId, event.uid, event.title, event.start]) } : undefined;
}

async function matchingOverride(config: RotationConfig, day: string, options: ResolveOptions) {
  for (const rule of config.events) {
    const target = available(rule.imageSourceId, 'image');
    if (!target) continue;
    const window = await eventWindow(rule, day, options);
    if (window) return { target, window };
  }
}

function chooseSource(config: RotationConfig, sourceId: string, key: string) {
  const eligible = config.choices.flatMap(choice => {
    const source = available(choice.sourceId, 'image');
    return source && choice.weight > 0 ? [{ source, weight: choice.weight }] : [];
  });
  let cursor = fraction(sourceId + ':' + key) * eligible.reduce((sum, choice) => sum + choice.weight, 0);
  const index = eligible.findIndex(choice => (cursor -= choice.weight) < 0);
  if (index < 0) return [];
  return [eligible[index].source, ...eligible.filter((_, i) => i !== index).map(choice => choice.source)];
}

async function resolveRotation(source: Source, config: RotationConfig, options: ResolveOptions): Promise<PhotoResult | undefined> {
  const day = config.events.length && !options.window?.event ? localDay(options.now, options.timezone) : undefined;
  const today = day ? await matchingOverride(config, day, options) : undefined;
  let current: PhotoResult | undefined;
  if (today && (!options.work || options.needsPhoto || isCompositeSource(today.target))) {
    const selected = resolvePhoto(today.target, { ...options, window: today.window });
    current = options.work ? await selected : await selected.catch(() => undefined);
  }
  if (!today || ((!options.work || options.needsPhoto) && !current && !options.keepFailedOverride)) {
    current = await resolveRotationChoice(source, config, options, day);
  }
  if (source.id === options.rootId) await prepareNextOverride(config, day, options);
  return current;
}

function eventPreparationTime(event: CalendarEvent, day: string, timezone?: string) {
  if (!event.allDay) return new Date(event.start);
  const noonUtc = new Date(day + 'T12:00:00Z');
  // In UTC+12 and farther east, noon UTC belongs to the next local day.
  return localDay(noonUtc, timezone) === day ? noonUtc : new Date(day + 'T00:00:00Z');
}

async function prepareNextOverride(config: RotationConfig, day: string | undefined, options: ResolveOptions) {
  if (day && options.work && !options.manual && !options.needsPhoto) {
    const upcomingDay = nextDay(day);
    const prepareUpcoming = async () => {
      const upcomingOptions = { ...options, contextSources: new Map<string, Source>() };
      const upcoming = await matchingOverride(config, upcomingDay, upcomingOptions);
      if (upcoming && isCompositeSource(upcoming.target)) {
        const now = eventPreparationTime(upcoming.window.event, upcomingDay, options.timezone);
        await resolvePhoto(upcoming.target, { ...upcomingOptions, now, window: upcoming.window });
      }
    };
    if (options.deferUpcoming) options.deferUpcoming(prepareUpcoming);
    else await prepareUpcoming();
  }
}

async function resolveRotationChoice(source: Source, config: RotationConfig, options: ResolveOptions, overrideDay?: string) {
  const event = options.window?.event;
  const now = event
    ? eventPreparationTime(event, eventDay(event, options.timezone) ?? localDay(options.now, options.timezone), options.timezone)
    : options.now;
  const key = windowKey(config.cadence, now, options.timezone);
  const candidates = chooseSource(config, source.id, key);
  const window = options.window?.event ? options.window : { key: [options.window?.key, source.id, key].filter(Boolean).join('/') };
  const originalsOnly = options.requirePrepared && candidates[0] && !isCompositeSource(candidates[0]);
  const winningSourceId = candidates[0]?.id;
  const dispatchConflict = options.work && !options.needsPhoto
    ? () => {
      const conflict = options.dispatchConflict?.();
      if (conflict) return conflict;
      const time = options.dispatchClock?.();
      if (!event && time && (windowKey(config.cadence, time, options.timezone) !== key ||
        (overrideDay && localDay(time, options.timezone) !== overrideDay))) return scheduleConflict;
      if (chooseSource(config, source.id, key)[0]?.id !== winningSourceId) return assignmentConflict;
    }
    : options.dispatchConflict;
  for (const candidate of candidates) {
    if (originalsOnly && isCompositeSource(candidate)) continue;
    // The worker visits only the winning source. Display may fall back.
    if (options.work && !options.needsPhoto && !isCompositeSource(candidate)) return;
    try {
      const photo = await resolvePhoto(candidate, { ...options, now, window, dispatchConflict });
      if (photo || (options.work && !options.needsPhoto)) return photo;
    } catch (error) {
      if (options.work) throw error;
    }
    if (options.requirePrepared && !originalsOnly) return;
  }
}

const contextPattern = /\{\{\s*(weather\.(?:condition|temperature)|calendar\.title)\s*\}\}/g;

async function expandPrompt(prompt: string, config: GeneratedConfig, options: ResolveOptions) {
  const variables = Array.from(prompt.matchAll(contextPattern), item => item[1]);
  if (!variables.length) return prompt;
  const weather = config.weatherSourceId && variables.some(value => value.startsWith('weather.'))
    ? await waitForProvider(contextData(config.weatherSourceId, 'weather', options.contextSources), options.work) as WeatherData | null : null;
  const day = localDay(options.now, options.timezone);
  const calendar = !options.window?.event && config.calendarSourceId && variables.includes('calendar.title')
    ? await waitForProvider(contextData(config.calendarSourceId, 'calendar', options.contextSources), options.work) : null;
  const event = options.window?.event ?? (Array.isArray(calendar) ? calendar.find(item => eventDay(item, options.timezone) === day) : undefined);
  const values: Record<string, string | undefined> = {
    'weather.condition': weather?.forecast?.status ?? weather?.status,
    'weather.temperature': typeof weather?.temperature === 'number'
      ? String(weather.temperature) + (weather.temperatureUnit ?? '') : undefined,
    'calendar.title': event?.title,
  };
  return prompt.replace(contextPattern, (_, key: string) => values[key]?.slice(0, 200) ?? 'unavailable');
}

function savedPhoto(png: Buffer, source: Source): ImageData {
  return { sourceName: source.name, imageDataUrl: 'data:image/png;base64,' + png.toString('base64') };
}

function sharedDispatchConflict(guards: Iterable<DispatchGuard>) {
  let conflict: string | undefined;
  for (const check of guards) {
    const reason = check();
    if (!reason) return;
    conflict ??= reason;
  }
  return conflict;
}

async function resolveGenerated(source: Source, config: GeneratedConfig, options: ResolveOptions,
  referenceId?: string): Promise<PhotoResult | undefined> {
  const window = options.window?.key ?? windowKey(config.cadence, options.now, options.timezone);
  const layoutSuffix = referenceId && options.selection.mode === 'match_screen' ? matchLayoutSuffix : '';
  const key: ImageKey = { rootId: options.rootId, sourceId: source.id, orientation: options.selection.orientation,
    window: window + layoutSuffix,
    isEvent: options.window?.event ? 1 : 0, requestedAt: options.now.getTime() };
  const readinessOnly = options.readinessOnly && !options.needsPhoto;
  const row = imageState(key, !readinessOnly);
  if (row?.has_png) return row.png ? savedPhoto(row.png, source) : undefined;

  const reference = referenceId ? available(referenceId, 'image') : undefined;
  if (!options.work) {
    if (options.requirePrepared) return;
    if (reference) {
      const original = await resolvePhoto(reference, options).catch(() => undefined);
      if (original) return original;
    }
    const previous = key.isEvent ? undefined : fallbackImage(key);
    return previous ? savedPhoto(previous.png, source) : undefined;
  }
  const revisions = [...options.visited.values()].map(({ id, updatedAt, providerId, config }) =>
    [id, updatedAt, providerId, config]);
  const pendingKey = JSON.stringify([key.rootId, key.sourceId, key.orientation, key.window, options.timezone, revisions]);
  const event = options.window?.event;
  const expiresDay = event && eventDay(event, options.timezone);
  let pending = preparing.get(pendingKey);
  const guard: DispatchGuard = () => {
    const conflict = options.dispatchConflict?.();
    if (conflict) return conflict;
    const time = options.dispatchClock?.();
    if (!time) return;
    if (expiresDay && expiresDay < localDay(time, options.timezone)) return scheduleConflict;
    if (!options.window && windowKey(config.cadence, time, options.timezone) !== window) return scheduleConflict;
  };
  if (!pending) {
    const guards = new Set([guard]);
    const shared = { ...options, dispatchConflict: () => sharedDispatchConflict(guards) };
    const result = prepareGenerated(source, config, shared, options.work, key, referenceId)
      .finally(() => preparing.delete(pendingKey));
    pending = { result, guards };
    preparing.set(pendingKey, pending);
  } else {
    pending.guards.add(guard);
  }
  try {
    const { png, readPaidImage } = await pending.result;
    if (readPaidImage && !options.needsPhoto) options.onPaidImage?.(readPaidImage);
    if (!readinessOnly) return savedPhoto(png, source);
  } catch (error) {
    if (options.manual || options.needsPhoto) throw error;
  }
}

function sameSource(left: Source, right: Source) {
  return left.updatedAt === right.updatedAt && left.providerId === right.providerId &&
    JSON.stringify(left.config) === JSON.stringify(right.config);
}

function changedDependencies(dependencies: readonly Source[]) {
  return dependencies.some(selected => {
    const current = getSourceById(selected.id);
    return !current?.enabled || !getProviderPlugin(current.providerId)?.enabled || !sameSource(current, selected);
  });
}

async function prepareGenerated(source: Source, config: GeneratedConfig, options: ResolveOptions, signal: AbortSignal,
  key: ImageKey, referenceId?: string) {
  signal.throwIfAborted();
  const row = imageState(key);
  if (row?.png) return { png: row.png };
  if (row?.attempted) {
    throw new ImageRequestError(row.error ?? (row.ready ? 'The cached AI image for this period has expired'
      : 'The AI request for this period was interrupted'));
  }
  if (referenceId && !options.manual && row?.preparation_retry_delayed && row.error && row.error !== keyOpenError) {
    throw new ImageRequestError(row.error);
  }
  const connection = getAiConnection(config.connectionId);
  if (!connection) throw new ImageRequestError('The AI connection is unavailable');
  if (row?.rejected_credential === connection.credential_revision) {
    throw new ImageRequestError(row.error ?? 'OpenAI rejected the saved key. Update it and try again.');
  }
  if (!hasAvailableRequests(connection.id, connection.monthly_limit)) {
    throw new ImageRequestError('The AI connection has reached its monthly request limit');
  }
  const reference = referenceId ? available(referenceId, 'image') : undefined;
  if (referenceId && !reference) throw new ImageRequestError('The remix source photo is unavailable');

  const candidates = config.prompts.map((prompt, index) => ({ ...prompt, index })).filter(prompt => prompt.enabled);
  const lastPrompt = previousPromptIndex(key);
  const distinct = candidates.filter(prompt => prompt.index !== lastPrompt);
  const choices = distinct.length ? distinct : candidates;
  const chosen = choices[Math.floor(fraction(source.id + ':' + key.window) * choices.length)];
  const referenceSources = options.referenceSources ?? new Map<string, Source>();
  const dependencies = () => [...options.visited.values(), ...referenceSources.values(), ...options.contextSources.values()];
  const preparationConflict = () => changedDependencies(dependencies())
    ? 'The image source changed during preparation. Generate again.' : options.dispatchConflict?.();
  let upload: Blob | undefined;
  let prompt: string;
  try {
    if (referenceId) {
      const photos = reference && await resolvePhoto(reference, { ...options, needsPhoto: true, referenceSources });
      const photo = photos && ('photos' in photos ? photos.photos[0] : photos);
      if (!photo) throw new ImageRequestError('The remix source has no usable photo');
      const readSignal = photoReadSignal(signal);
      upload = await waitForProvider(prepareReference(photo, readSignal), readSignal);
    }
    prompt = await expandPrompt(chosen.text, config, options);
    signal.throwIfAborted();
  } catch (error) {
    signal.throwIfAborted();
    const message = error instanceof ImageRequestError ? error.message
      : error instanceof DOMException && error.name === 'TimeoutError' ? 'Timed out reading a photo for the remix'
        : 'Could not prepare the image or open the AI connection';
    const conflict = preparationConflict();
    if (conflict) throw new ImageRequestError(conflict);
    recordPreparationError(key, message, getAiConnection(connection.id)?.credential_revision);
    throw new ImageRequestError(message);
  }
  const conflict = preparationConflict();
  if (conflict) throw new ImageRequestError(conflict);
  const latestConnection = getAiConnection(connection.id);
  if (!latestConnection) throw new ImageRequestError('The AI connection is unavailable');
  const selectedSources = dependencies();
  const png = await dispatchImage(key, chosen.index, latestConnection, prompt, upload, signal);
  const readPaidImage = () => {
    if (changedDependencies(selectedSources)) return;
    const saved = imageState(key)?.png;
    if (saved) return savedPhoto(saved, source);
  };
  return { png, readPaidImage };
}

async function dispatchImage(key: ImageKey, promptIndex: number,
  connection: NonNullable<ReturnType<typeof getAiConnection>>, prompt: string, reference: Blob | undefined, signal: AbortSignal) {
  let apiKey: string;
  try {
    apiKey = readAiApiKey(connection);
  } catch {
    recordPreparationError(key, keyOpenError, connection.credential_revision);
    throw new ImageRequestError(keyOpenError);
  }
  const month = claimImage(key, promptIndex, connection.id);
  if (!month) {
    throw new ImageRequestError('The AI request is already reserved or the connection has reached its monthly request limit');
  }
  try {
    const pricing = getOpenAiPriceCatalog().catch(() => undefined);
    const { png, usage } = await imageProviders[connection.provider]({ connection, apiKey, prompt, orientation: key.orientation, reference, signal });
    const archived = finishImage(key, png, { connectionId: connection.id, retentionDays: connection.retention_days });
    const flush = archived ? flushArchiveImage(archived).catch(() => console.warn('Could not write an AI image to the archive')) : undefined;
    try {
      const cost = openAiImageCost((await pricing)?.rates.get(connection.model), usage);
      if (cost !== undefined) recordImageCost(connection.id, month, cost);
    } catch {
      console.warn('Could not record the estimated AI image cost');
    }
    await flush;
    return png;
  } catch (error) {
    if (error instanceof ImageRequestError && error.status === 401) {
      const message = 'OpenAI rejected the saved key (HTTP 401). Update it and try again.';
      releaseRejectedCredential(key, connection.id, month, connection.credential_revision, message);
      throw new ImageRequestError(message, 401);
    }
    const message = signal.aborted ? 'The AI request for this period was interrupted'
      : error instanceof ImageRequestError ? error.message : 'Could not save the generated image';
    finishImage(key, message);
    signal.throwIfAborted();
    throw new ImageRequestError(message);
  }
}

async function resolvePhoto(source: Source, options: ResolveOptions): Promise<PhotoResult | undefined> {
  options.work?.throwIfAborted();
  if (!source.enabled || !getProviderPlugin(source.providerId)?.enabled || options.visited.has(source.id)) return;
  if (options.referenceSources && !options.referenceSources.has(source.id)) options.referenceSources.set(source.id, source);
  if (!isCompositeSource(source)) {
    const signal = photoReadSignal(options.work);
    const data = await waitForProvider(fetchProviderData(source, { photoSelection: options.selection, signal }), signal);
    return asPhotos(data);
  }
  const travelled = { ...options, visited: new Map(options.visited).set(source.id, source) };
  if (source.providerId === imageRotationId) {
    const config = rotationConfig.safeParse(source.config);
    if (config.success) return resolveRotation(source, config.data, travelled);
  } else if (source.providerId === aiRemixId) {
    const config = remixConfig.safeParse(source.config);
    if (config.success) return resolveGenerated(source, config.data, travelled, config.data.imageSourceId);
  } else if (source.providerId === aiArtworkId) {
    const config = artworkConfig.safeParse(source.config);
    if (config.success) return resolveGenerated(source, config.data, travelled);
  }
}

export function resolveImageSource(source: Source, selection: PhotoSelectionRequest, now: Date, timezone: string | undefined,
  work?: AbortSignal, manual = false, deferUpcoming?: ResolveOptions['deferUpcoming'],
  canDispatch?: () => boolean,
  { readinessOnly = false, dispatchClock, dispatchTimezone, onPaidImage }: {
    readinessOnly?: boolean; dispatchClock?: () => Date; dispatchTimezone?: () => string | undefined;
    onPaidImage?: (read: ReadPaidImage) => void;
  } = {}) {
  const renderCalendarDeadline = work ? undefined : AbortSignal.timeout(1500);
  const dispatchConflict = () => {
    if (canDispatch?.() === false) return assignmentConflict;
    if (dispatchTimezone && dispatchTimezone() !== timezone) return scheduleConflict;
  };
  return resolvePhoto(source, { rootId: source.id, selection, now, timezone, visited: new Map(), contextSources: new Map(),
    work, manual, deferUpcoming, renderCalendarDeadline, dispatchConflict, readinessOnly, dispatchClock, onPaidImage });
}

export function resolvePreparedImage(source: Source, selection: PhotoSelectionRequest, now: Date, timezone: string | undefined,
  { keepFailedOverride = false } = {}) {
  return resolvePhoto(source, { rootId: source.id, selection, now, timezone, visited: new Map(), contextSources: new Map(),
    requirePrepared: true, keepFailedOverride, renderCalendarDeadline: AbortSignal.timeout(1500) });
}
