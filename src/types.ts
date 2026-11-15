// Core domain types for InkStack

export interface Device {
  id: string;
  name: string;
  enabled: boolean;
  scheduleMode: 'global' | 'override';
  scheduleCron: string | null;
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

export type ProviderCategory = 'weather' | 'calendar' | 'image' | 'date_time' | 'custom';

export interface Source {
  id: string;
  name: string;
  providerId: string;
  category: ProviderCategory;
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
  createdAt: string;
}

// Plugin manifest types
export interface ProviderManifestField {
  id: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'enum' | 'secret';
  required?: boolean;
  default?: unknown;
  options?: string[]; // for enum type
  description?: string;
}

export interface ProviderManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  category: ProviderCategory;
  fields: ProviderManifestField[];
}

export interface TemplateSlot {
  slotId: string;
  category: ProviderCategory;
  min: number;
  max: number;
  label?: string;
  description?: string;
}

export interface TemplateSettingField {
  id: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'enum';
  required?: boolean;
  default?: unknown;
  options?: string[]; // for enum type
  group?: string;
  description?: string;
}

export interface TemplateManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  slots: TemplateSlot[];
  settings: TemplateSettingField[];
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
  temperature: number;
  humidity: number;
  status: string;
  windSpeed: number;
  windDirection: number;
}

export interface CalendarEvent {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  sourceName: string;
  uid?: string;
}

export interface ImageData {
  imageLocalPath: string;
  sourceName: string;
}

export interface DateTimeData {
  now: string;
  timezone: string;
}

export type ProviderData = WeatherData | CalendarEvent[] | ImageData | DateTimeData;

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
  globalCron: string;
  generateOnStartup: boolean;
  historyRetentionDays: number;
  historyMaxRunsPerDevice: number;
  locale: string;
  timezone: string;
  allowCustomProviders: boolean;
  allowCustomTemplates: boolean;
}

// Session data
export interface SessionData {
  userId: number;
  username: string;
}

declare module 'express-session' {
  interface SessionData {
    user?: {
      userId: number;
      username: string;
    };
  }
}
