export const aiArtworkId = 'ai_artwork';
export const aiRemixId = 'ai_photo_remix';
export const imageRotationId = 'image_rotation';
export const compositeImageProviders = [aiArtworkId, aiRemixId, imageRotationId] as readonly string[];

export const openAIImageModels = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.5-flare'] as const;
export const openAiImageModelId = /^gpt-image-(?:[2-9]|[1-9][0-9]+)(?:\.[0-9]+)?(?:-[a-z][a-z0-9]*)?(?:-[0-9]{4}-[0-9]{2}-[0-9]{2})?$/;
export const imageQualities = ['low', 'medium', 'high', 'xhigh', 'max', 'auto'] as const;
export type ImageQuality = typeof imageQualities[number];

export function qualitiesForImageModel(model: string): readonly ImageQuality[] {
  return /^gpt-image-2\.[56](?:-|$)/.test(model) ? imageQualities : ['low', 'medium', 'high', 'auto'];
}

export const openAiImageSizes = { portrait: '1024x1536', landscape: '1536x1024', square: '1024x1024' } as const;

export const aiCostCurrencies = ['USD', 'GBP', 'EUR'] as const;
export type AiCostCurrency = typeof aiCostCurrencies[number];

export interface AiCostDisplay {
  currency: AiCostCurrency;
  rateFromUsd: number | null;
  rateDate: string | null;
}

export interface AiConnection {
  id: string;
  name: string;
  provider: 'openai';
  model: string;
  quality: ImageQuality;
  monthlyLimit: number;
  retentionDays: number;
  requestsThisMonth: number;
  estimatedCostUsd: number;
  costedRequestsThisMonth: number;
}

export interface OpenAiPriceCatalog {
  imageOutputUsdPerMillion: Record<string, number>;
  source: 'litellm' | 'bundled';
  bundledModels: string[];
}

export const artworkPrompts = [
  'Paint a peaceful coastal village as a hand-painted animation background, with bold shapes, a clear foreground and a limited colour palette.',
  'Draw a woodland scene in the style of a colourful storybook, with textured brushwork and a strong silhouette.',
  'Illustrate an imagined city at dusk as a retro animated film still, with simple forms and striking blocks of colour.',
];

export const remixPrompts = [
  'Restyle the photo as a warm hand-painted Japanese animated film still, with soft gouache backgrounds, expressive silhouettes and a clear composition.',
  'Restyle the photo as a lively shōnen anime frame, with clean black ink, dynamic forms and vivid cel shading.',
  'Restyle the photo as a playful animated sitcom scene, with crisp outlines, flat bright colours and exaggerated expressions.',
  'Restyle the photo as a hand-cut paper animation scene with layered shapes, visible paper texture and broad blocks of colour.',
];
