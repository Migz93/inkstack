import type { ProviderCategory, ProviderManifest, TemplateManifest } from './types/pluginManifests.js';
import type { AiCostCurrency } from './types/aiImages.js';
import type { CalendarFeedColour } from './types/calendarFeedColours.js';

export type {
  ProviderCategory, ProviderManifest, ProviderManifestField, TemplateEditorCondition,
  TemplateEditorSection, TemplateManifest, TemplateSettingField, TemplateSlot,
} from './types/pluginManifests.js';

// Core domain types for InkStack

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
}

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
  einkProcessingEnabled: boolean;
  flipOutput: boolean;
  flipPreview: boolean;
  createdAt: string;
  updatedAt: string;
}


export type { CalendarFeedColour };

export interface Source {
  id: string;
  name: string;
  providerId: string;
  category: ProviderCategory;
  calendarColour: CalendarFeedColour | null;
  config: Record<string, unknown>;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ScreenSourceLink {
  screenId: string;
  slotId: string;
  sourceId: string;
  position: number;
}

export interface Run {
  id: string;
  deviceId: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'success' | 'failed';
  errorMessage: string | null;
}

export interface RunAsset {
  runId: string;
  screenId: string;
  filePath: string;
}

export interface User {
  id: number;
  username: string;
  passwordHash: string;
  sessionVersion: number;
  createdAt: string;
}

export interface DiscoveredPlugin {
  id: string;
  type: 'provider' | 'template';
  manifest: ProviderManifest | TemplateManifest;
  path: string;
  isBuiltIn: boolean;
  enabled: boolean;
}

// Normalized data contracts for providers
export interface WeatherData {
  temperature?: number;
  temperatureUnit?: '°C' | '°F';
  humidity?: number;
  status?: string;
  windSpeed?: number;
  windSpeedUnit?: 'km/h' | 'mph';
  windDirection?: number;
  forecast?: { low?: number; high?: number; status?: string };
}

export interface CalendarEvent {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  sourceName: string;
  uid?: string;
  feedColour?: CalendarFeedColour;
}

export type ImageData = { sourceName: string } & (
  { imageLocalPath: string } | { imageDataUrl: string }
);

export interface PhotoSelectionRequest {
  screenId: string;
  mode: 'match_screen' | 'smart';
  orientation: 'landscape' | 'portrait' | 'square';
}

export interface ImageSelectionData {
  photos: ImageData[];
  fit?: 'contain';
}

export interface DateTimeData {
  now: string;
  timezone: string;
}

export type ProviderData = WeatherData | CalendarEvent[] | ImageData | ImageSelectionData | DateTimeData;

// Render model passed to templates
export interface RenderModel {
  screen: Screen;
  device: Device;
  templateSettings: Record<string, unknown>;
  fontFamily: string;
  baseBodyFontPx: number;
  sourceDataBySlot: Record<string, ProviderData | ProviderData[]>;
}

// Global settings
export interface GlobalSettings {
  aiCostCurrency: AiCostCurrency;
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

// Session data
export interface AuthenticatedUser {
  userId: number;
  username: string;
  sessionVersion?: number;
}

declare module 'express-session' {
  interface SessionData {
    user?: AuthenticatedUser;
  }
}
