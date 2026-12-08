import type { TemplateManifest } from '../../../src/types/pluginManifests';
import type { CalendarFeedColour } from '../../../src/types/calendarFeedColours';

import type { AiConnection, AiCostCurrency, AiCostDisplay, OpenAiPriceCatalog } from '../../../src/types/aiImages';

const API_BASE = '';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

let csrfRequest: Promise<string> | undefined;

function requestCsrfToken(signal?: AbortSignal | null): Promise<string> {
  signal?.throwIfAborted();
  const pending = csrfRequest ??= fetchApi<{ token: string }>('/auth/csrf-token', { cache: 'no-store' })
    .then(({ token }) => token)
    .finally(() => { csrfRequest = undefined; });
  if (!signal) return pending;

  // Stop waiting for this caller while the shared request serves other writes.
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

async function fetchApi<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const method = options.method?.toUpperCase() ?? 'GET';
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers.set('X-CSRF-Token', await requestCsrfToken(options.signal));
  }
  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Request failed' }));
    throw new ApiError(error?.error || 'Request failed', response.status);
  }

  return response.json();
}

async function withRequestTimeout<T>(request: (signal: AbortSignal) => Promise<T>, timeout: number, parent?: AbortSignal): Promise<T> {
  parent?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(parent?.reason);
  parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeout);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}

async function generate(path: string) {
  const started = await fetchApi<{ jobId?: string }>(path, {
    method: 'POST', headers: { Prefer: 'respond-async' },
  });
  if (!started.jobId) return;
  const statusPath = '/api/generate/jobs/' + encodeURIComponent(started.jobId);
  const deadline = performance.now() + 15 * 60_000;
  while (performance.now() < deadline) {
    let job: { status: 'pending' | 'complete'; error?: string } | undefined;
    try {
      job = await withRequestTimeout(signal => fetchApi<typeof job>(statusPath, { cache: 'no-store', signal }),
        Math.max(0, Math.min(10_000, deadline - performance.now())));
    } catch (error) {
      const transient = (error instanceof DOMException && error.name === 'TimeoutError') || error instanceof TypeError ||
        (error instanceof ApiError && (error.status === 408 || error.status === 429 || error.status >= 500));
      if (!transient) throw error;
    }
    if (job?.status === 'complete') {
      if (job.error) throw new Error(job.error);
      return;
    }
    await new Promise(resolve => window.setTimeout(resolve, Math.max(0, Math.min(2_000, deadline - performance.now()))));
  }
  throw new Error('Generation is still running in the background. Check the screen again shortly.');
}

export const api = {
  getBoardProfiles: () => fetchApi<BoardProfile[]>('/api/hardware/boards'),
  getHardwareSetupDefaults: (signal: AbortSignal) =>
    withRequestTimeout(requestSignal => fetchApi<HardwareSetupDefaults>('/api/hardware/setup-defaults', { signal: requestSignal }), 5000, signal),
  getHardwareSetupPassword: (ssid: string) =>
    fetchApi<{ password: string }>('/api/hardware/setup-defaults/password', {
      method: 'POST', body: JSON.stringify({ ssid }), cache: 'no-store', signal: AbortSignal.timeout(5000),
    }),
  getHardware: (id: string, signal?: AbortSignal, timeout?: number) => {
    const request = (requestSignal?: AbortSignal) =>
      fetchApi<HardwareConnection | null>('/api/hardware/devices/' + id, { signal: requestSignal });
    return timeout === undefined ? request(signal) : withRequestTimeout(request, timeout, signal);
  },
  createDeviceCredential: (id: string, boardId: string, screenId?: string, wakeIntervalSeconds?: number) =>
    fetchApi<{ credential: string }>('/api/hardware/devices/' + id + '/credential', {
      method: 'POST', body: JSON.stringify({ boardId, screenId, wakeIntervalSeconds }),
    }),
  setHardwareHostname: (id: string, hostname: string) =>
    fetchApi<HardwareConnection>('/api/hardware/devices/' + id + '/hostname', {
      method: 'PUT', body: JSON.stringify({ hostname }),
    }),
  setHardwareWakeInterval: (id: string, wakeIntervalSeconds: number) =>
    fetchApi<HardwareConnection>('/api/hardware/devices/' + id + '/wake-interval', {
      method: 'PUT', body: JSON.stringify({ wakeIntervalSeconds }),
    }),
  setHardwareDailyWake: (id: string, schedule: { time: string; timezone: string }) =>
    fetchApi<HardwareConnection>('/api/hardware/devices/' + id + '/daily-wake', {
      method: 'PUT', body: JSON.stringify(schedule),
    }),
  setHardwareAssignment: (id: string, outputId: string, screenId: string | null) =>
    fetchApi<HardwareConnection>('/api/hardware/devices/' + id + '/assignment', {
      method: 'PUT', body: JSON.stringify({ outputId, screenId }),
    }),
  removeHardware: (id: string) =>
    fetchApi<{ success: boolean }>('/api/hardware/devices/' + id, { method: 'DELETE' }),

  // Auth
  getSetupStatus: (signal?: AbortSignal) => fetchApi<{ needsSetup: boolean }>('/auth/setup-status', { signal }),
  setup: (data: { username: string; password: string }) =>
    fetchApi<{ success: boolean }>('/auth/setup', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  login: (data: { username: string; password: string }) =>
    fetchApi<{ success: boolean; user: { id: number; username: string } }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  logout: () => fetchApi<{ success: boolean }>('/auth/logout', { method: 'POST' }),
  getMe: (signal?: AbortSignal) => fetchApi<{ user: { id: number; username: string } }>('/auth/me', { signal }),
  changePassword: (data: { currentPassword: string; newPassword: string }) =>
    fetchApi<{ success: boolean }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Devices
  getDevices: () => fetchApi<Device[]>('/api/devices'),
  getDevice: (id: string) => fetchApi<Device>(`/api/devices/${id}`),
  createDevice: (data: Partial<Device>) =>
    fetchApi<Device>('/api/devices', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateDevice: (id: string, data: Partial<Device>) =>
    fetchApi<Device>(`/api/devices/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteDevice: (id: string) =>
    fetchApi<{ success: boolean }>(`/api/devices/${id}`, { method: 'DELETE' }),

  // Screens
  getScreens: (deviceId: string) => fetchApi<Screen[]>(`/api/devices/${deviceId}/screens`),
  getScreen: (id: string) => fetchApi<Screen>(`/api/screens/${id}`),
  createScreen: (deviceId: string, data: Partial<Screen>) =>
    fetchApi<Screen>(`/api/devices/${deviceId}/screens`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateScreen: (id: string, data: Partial<Screen> & { links?: { slotId: string; sourceId: string }[] }) =>
    fetchApi<Screen>(`/api/screens/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteScreen: (id: string) =>
    fetchApi<{ success: boolean }>(`/api/screens/${id}`, { method: 'DELETE' }),
  setScreenSources: (id: string, links: { slotId: string; sourceId: string }[]) =>
    fetchApi<{ success: boolean }>(`/api/screens/${id}/sources`, {
      method: 'PUT',
      body: JSON.stringify({ links }),
    }),
  regenerateToken: (id: string) =>
    fetchApi<{ publicToken: string }>(`/api/screens/${id}/regenerate-token`, { method: 'POST' }),

  // AI Generation
  getAiConnections: (signal?: AbortSignal) => fetchApi<AiConnection[]>('/api/ai-generation/connections', { signal }),
  getAiCostDisplay: (signal?: AbortSignal) => fetchApi<AiCostDisplay>('/api/ai-generation/cost-display', { signal }),
  setAiCostCurrency: (currency: AiCostCurrency) => fetchApi<AiCostDisplay>('/api/ai-generation/cost-display', {
    method: 'PUT', body: JSON.stringify({ currency }),
  }),
  getOpenAiPrices: (signal?: AbortSignal) => fetchApi<OpenAiPriceCatalog>('/api/ai-generation/openai/prices', { signal }),
  getOpenAiModels: (apiKey: string, connectionId?: string, signal?: AbortSignal) =>
    fetchApi<string[]>('/api/ai-generation/openai/models', {
      method: 'POST', body: JSON.stringify({ apiKey, connectionId }), signal,
    }),
  saveAiConnection: (input: Omit<AiConnection, 'id' | 'requestsThisMonth' | 'estimatedCostUsd' | 'costedRequestsThisMonth'> & { apiKey: string }, id?: string) =>
    fetchApi<AiConnection>('/api/ai-generation/connections' + (id ? '/' + id : ''), {
      method: id ? 'PUT' : 'POST', body: JSON.stringify(input),
    }),
  deleteAiConnection: (id: string) =>
    fetchApi<{ success: boolean }>('/api/ai-generation/connections/' + id, { method: 'DELETE' }),

  // Sources
  browseSmbFolders: (config: Record<string, unknown>, sourceId?: string) =>
    fetchApi<{ folders: string[] }>('/api/sources/smb/folders', {
      method: 'POST', body: JSON.stringify({ config, sourceId }),
    }),
  testSource: (providerId: string, config: Record<string, unknown>, sourceId?: string) =>
    fetchApi<{ photoCount: number | null }>('/api/sources/test', {
      method: 'POST', body: JSON.stringify({ providerId, config, sourceId }),
    }),
  getSources: () => fetchApi<Source[]>('/api/sources'),
  getSource: (id: string) => fetchApi<Source>(`/api/sources/${id}`),
  createSource: (data: Partial<Source>) =>
    fetchApi<Source>('/api/sources', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateSource: (id: string, data: Partial<Source>) =>
    fetchApi<Source>(`/api/sources/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteSource: (id: string) =>
    fetchApi<{ success: boolean }>(`/api/sources/${id}`, { method: 'DELETE' }),

  // Generation
  generateDevice: (id: string) => generate(`/api/generate/device/${id}`),
  generateAll: () => generate('/api/generate/all'),
  generateScreen: (id: string) => generate(`/api/generate/screen/${id}`),

  // History
  getDeviceHistoryTimeline: (id: string, page: number, signal?: AbortSignal) =>
    fetchApi<HistoryTimeline>(`/api/devices/${id}/history/timeline?page=${page}`, { signal }),

  // Settings
  getHealth: (signal?: AbortSignal) => fetchApi<{ version: string }>('/health', { signal }),
  getSettings: () => fetchApi<Settings>('/api/settings'),
  updateSettings: (data: Partial<Omit<Settings, 'hardwareSetupDefaults'>> & {
    hardwareSetupDefaults?: Pick<HardwareSetupDefaults, 'ssid' | 'server'> & { password?: string | null };
  }) =>
    fetchApi<Settings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  // Plugins
  getProviderPlugins: () => fetchApi<ProviderPlugin[]>('/api/plugins/providers'),
  getTemplatePlugins: () => fetchApi<TemplatePlugin[]>('/api/plugins/templates'),
  setPluginEnabled: (type: 'provider' | 'template', id: string, enabled: boolean) =>
    fetchApi<{ success: boolean }>(`/api/plugins/${type}/${id}/enabled`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),

  // Fonts
  getFonts: () => fetchApi<string[]>('/api/fonts'),

  // Diagnostics
  getDiagnostics: () => fetchApi<Diagnostics>('/api/diagnostics'),
};

// Types
export interface Device {
  id: string;
  name: string;
  enabled: boolean;
  scheduleMode: 'global' | 'override';
  scheduleCron: string | null;
  smartGeneration: boolean;
  defaultFontFamily: string;
  createdAt: string;
  updatedAt: string;
  screenCount?: number;
  screens?: ScreenPreview[];
  latestRun?: Run | null;
}

export type ScreenPreview = Pick<Screen, 'id' | 'name' | 'width' | 'height' | 'flipOutput' | 'previewUpdatedAt'>;

export interface Screen {
  id: string;
  deviceId: string;
  name: string;
  width: number;
  height: number;
  templateId: string;
  templateSettings: Record<string, unknown>;
  fontFamilyOverride: string | null;
  baseBodyFontPx: number;
  publicToken: string;
  previewUpdatedAt?: string | null;
  einkProcessingEnabled: boolean;
  flipOutput: boolean;
  createdAt: string;
  updatedAt: string;
  sourceLinks?: { slotId: string; sourceId: string; position: number }[];
}

export interface Source {
  aiAttempt?: { error: string | null; ready: 0 | 1 | null };
  id: string;
  name: string;
  providerId: string;
  category: string;
  calendarColour: CalendarFeedColour | null;
  config: Record<string, unknown>;
  usedBy?: { deviceId: string; deviceName: string; screenId: string; screenName: string }[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Run {
  id: string;
  deviceId: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'success' | 'failed';
  errorMessage: string | null;
}

export interface ArchivedRun extends Run {
  archiveTimestamp: string;
  screenIds: string[];
  previewRotations: Record<string, boolean>;
}

export interface BoardCheckIn {
  id: number;
  reportedAt: string;
  wakeCheckInAt: string | null;
  wifiRssi: number | null;
  uptimeSeconds: number | null;
  batteryMv: number | null;
  batteryPercent: number | null;
  expectedWakeAt: string | null;
  nextWakeAt: string | null;
}

export interface HistoryTimeline {
  refreshAfterMs?: number;
  page: number;
  pageSize: number;
  total: number;
  entries: ({ kind: 'generation'; run: ArchivedRun } | { kind: 'check-in'; checkIn: BoardCheckIn })[];
}

export interface HardwareSetupDefaults {
  ssid: string;
  server: string;
  hasPassword: boolean;
}

export interface Settings {
  hardwareSetupDefaults: HardwareSetupDefaults;
  globalCron: string;
  generateOnStartup: boolean;
  historyRetentionDays: number;
  historyMaxRunsPerDevice: number;
  locale: string;
  timezone: string;
  allowCustomProviders: boolean;
  allowCustomTemplates: boolean;
  allowCustomHardware: boolean;
}

export interface ProviderPlugin {
  id: string;
  name: string;
  description: string;
  version: string;
  category: string;
  isBuiltIn: boolean;
  enabled: boolean;
  connectionTest?: boolean;
  fields: { id: string; label: string; type: 'string' | 'number' | 'boolean' | 'enum' | 'secret'; required?: boolean; options?: string[]; default?: unknown }[];
}

export interface TemplatePlugin extends TemplateManifest {
  isBuiltIn: boolean;
  enabled: boolean;
}

export interface Diagnostics {
  sources: { total: number; enabled: number; builtIn: number; custom: number };
  templates: { total: number; enabled: number; builtIn: number; custom: number };
  playwright: { available: boolean };
  environment: { nodeVersion: string; platform: string };
}

export interface BoardProfile {
  id: string;
  name: string;
  chip: string;
  screens: HardwareScreenProfile[];
  guideUrl?: string;
  setup: string;
  outputs: { id: string; label: string }[];
}

export interface HardwareScreenProfile {
  id: string;
  name: string;
  width: number;
  height: number;
  connector: string;
  wiring?: { signal: string; display1: number; display2: number }[];
  flash: { chip: string; files: { name: string; address: number }[]; version?: string };
}

export interface HardwareConnection {
  boardId: string;
  screenProfileId: string | null;
  wakeIntervalSeconds: number;
  nextWakeAt: string | null;
  wakeComparison: { expectedAt: string; checkedInAt: string } | null;
  dailyWake: { time: string; timezone: string } | null;
  outputs: { id: string; label: string }[];
  lastSeenAt: string | null;
  firmwareVersion: string | null;
  hostname: string | null;
  requestedHostname: string | null;
  wifiRssi: number | null;
  uptimeSeconds: number | null;
  batteryMv: number | null;
  batteryPercent: number | null;
  assignments: {
    outputId: string;
    screenId: string | null;
    status: 'received' | 'displayed' | 'display_failed' | 'unavailable' | 'failed' | null;
    reportedAt: string | null;
  }[];
}
