import { z } from 'zod';
import { aiArtworkId, aiRemixId, imageRotationId, imageQualities, openAiImageModelId, qualitiesForImageModel } from '../types/aiImages.js';

const id = z.string().min(1).max(128);
const openAiApiKey = z.string().max(1024).refine(key => !/[^!-~]/.test(key), 'Enter a valid OpenAI API key');
export const openAiApiKeyInput = z.string().trim().pipe(openAiApiKey).optional();
export const storedOpenAiApiKey = openAiApiKey.refine(key => key.length > 0);
export const aiConnectionInput = z.object({
  name: z.string().trim().min(1).max(100),
  provider: z.literal('openai'),
  apiKey: openAiApiKeyInput,
  model: z.string().max(100).regex(openAiImageModelId),
  quality: z.enum(imageQualities),
  monthlyLimit: z.number().int().min(0).max(10000),
  retentionDays: z.number().int().nonnegative().optional(),
}).refine(input => qualitiesForImageModel(input.model).includes(input.quality), 'Quality is unavailable for this model');
export type AiConnectionInput = z.infer<typeof aiConnectionInput>;

const cadence = z.object({
  interval: z.number().int().min(1).max(365),
  unit: z.enum(['hour', 'day']),
});

const generated = z.object({
  connectionId: id,
  prompts: z.array(z.object({ text: z.string().trim().min(1).max(2000), enabled: z.boolean() })).min(1).max(30)
    .refine(prompts => prompts.some(prompt => prompt.enabled), 'Enable at least one prompt'),
  cadence,
  weatherSourceId: id.optional(),
  calendarSourceId: id.optional(),
});

export const artworkConfig = generated;
export const remixConfig = generated.extend({ imageSourceId: id });
export const rotationConfig = z.object({
  cadence,
  choices: z.array(z.object({ sourceId: id, weight: z.number().int().min(0).max(1000) })).min(2).max(10)
    .refine(choices => choices.some(choice => choice.weight > 0) &&
      new Set(choices.map(choice => choice.sourceId)).size === choices.length, 'Choose distinct sources and give at least one a positive weight'),
  events: z.array(z.object({
    calendarSourceId: id,
    title: z.string().trim().min(1).max(200),
    imageSourceId: id,
  })).max(30).default([]),
});

export const imageConfigs = { [aiArtworkId]: artworkConfig, [aiRemixId]: remixConfig, [imageRotationId]: rotationConfig };
export type Cadence = z.infer<typeof cadence>;
export type GeneratedConfig = z.infer<typeof generated>;
export type RotationConfig = z.infer<typeof rotationConfig>;
