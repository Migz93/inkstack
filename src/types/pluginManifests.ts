export type ProviderCategory = 'weather' | 'calendar' | 'image' | 'date_time' | 'custom';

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
  connectionTest?: boolean;
}

export interface TemplateSlot {
  slotId: string;
  category: ProviderCategory;
  min: number;
  max: number;
  label?: string;
  description?: string;
}

export type TemplateEditorCondition =
  | { slotId: string; providerId?: string | string[] }
  | { settingId: string; equals: boolean | string | number };

export interface TemplateEditorSection {
  id: string;
  label: string;
  collapsible?: boolean;
  icon?: 'image' | 'clock' | 'weather' | 'layout' | 'calendar' | 'events';
  slots?: string[];
  settings?: string[];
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
  showWhen?: TemplateEditorCondition[];
  summarize?: boolean;
  fullWidth?: boolean;
}

export interface TemplateManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  slots: TemplateSlot[];
  settings: TemplateSettingField[];
  editorSections?: TemplateEditorSection[];
}
