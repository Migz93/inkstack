export const aiArtworkId = 'ai_artwork';
export const aiRemixId = 'ai_photo_remix';
export const imageRotationId = 'image_rotation';
export const compositeImageProviders = [aiArtworkId, aiRemixId, imageRotationId] as readonly string[];

export const openAIImageModels = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.5-flare'] as const;
export const imageQualities = ['low', 'medium', 'high'] as const;

export interface AiConnection {
  id: string;
  name: string;
  provider: 'openai';
  model: typeof openAIImageModels[number];
  quality: typeof imageQualities[number];
  monthlyLimit: number;
  requestsThisMonth: number;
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
