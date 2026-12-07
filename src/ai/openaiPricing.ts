import { z } from 'zod';
import { readResponseText } from './remoteData.js';
import { openAiImageModelId, type OpenAiPriceCatalog } from '../types/aiImages.js';

const priceMapUrl = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const dayMs = 24 * 60 * 60_000;
type Rates = { textInput: number; imageInput: number; imageOutput: number };

const standardRates: Rates = { textInput: 5, imageInput: 8, imageOutput: 30 };
const bundledRates = new Map([
  'gpt-image-2', 'gpt-image-2-2026-04-21',
  'gpt-image-2.5-flare', 'gpt-image-2.5-flare-2026-09-08',
  'gpt-image-2.5-sunburst', 'gpt-image-2.5-sunburst-2026-09-08',
  'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst',
].map(id => [id, standardRates]));
let catalog: { rates: ReadonlyMap<string, Rates>; source: OpenAiPriceCatalog['source']; bundledModels: string[] } = {
  rates: bundledRates, source: 'bundled', bundledModels: [...bundledRates.keys()],
};
let refreshAfter = 0;
let pending: Promise<typeof catalog> | undefined;

const tokenPrice = z.number().min(0).max(0.001);
const priceEntry = z.object({
  litellm_provider: z.literal('openai'),
  mode: z.literal('image_generation'),
  input_cost_per_token: tokenPrice,
  input_cost_per_image_token: tokenPrice,
  output_cost_per_image_token: tokenPrice.positive(),
});

async function refreshPrices() {
  try {
    const response = await fetch(priceMapUrl, { redirect: 'error', signal: AbortSignal.timeout(4_000) });
    const entries = z.record(z.string(), z.unknown()).parse(JSON.parse(await readResponseText(response, 8 * 1024 * 1024)));
    const rates = new Map(bundledRates);
    const fallback = new Set(bundledRates.keys());
    let matches = 0;
    for (const [id, value] of Object.entries(entries)) {
      if (!openAiImageModelId.test(id)) continue;
      const entry = priceEntry.safeParse(value);
      if (!entry.success) continue;
      rates.set(id, {
        textInput: entry.data.input_cost_per_token * 1_000_000,
        imageInput: entry.data.input_cost_per_image_token * 1_000_000,
        imageOutput: entry.data.output_cost_per_image_token * 1_000_000,
      });
      fallback.delete(id);
      matches++;
    }
    if (!matches) throw new Error('No OpenAI image rates in the catalog');
    catalog = { rates, source: 'litellm', bundledModels: [...fallback] };
    refreshAfter = Date.now() + dayMs;
  } catch {
    refreshAfter = Date.now() + 10 * 60_000;
  }
  return catalog;
}

export function getOpenAiPriceCatalog() {
  if (Date.now() < refreshAfter) return Promise.resolve(catalog);
  pending ??= refreshPrices().finally(() => { pending = undefined; });
  return pending;
}

const tokens = z.number().int().min(0).max(10_000_000);
const usageSchema = z.object({
  input_tokens: tokens,
  output_tokens: tokens,
  input_tokens_details: z.object({ text_tokens: tokens, image_tokens: tokens }).optional(),
  output_tokens_details: z.object({ text_tokens: tokens, image_tokens: tokens }).optional(),
});

export function openAiImageCost(rates: Rates | undefined, usage: unknown) {
  if (!rates) return;
  const parsed = usageSchema.safeParse(usage);
  if (!parsed.success) return;
  const { input_tokens, output_tokens, input_tokens_details, output_tokens_details } = parsed.data;
  const textInput = input_tokens_details?.text_tokens ?? 0;
  const imageInput = input_tokens_details?.image_tokens ?? 0;
  const imageOutput = output_tokens_details?.image_tokens ?? output_tokens;
  const textOutput = output_tokens_details?.text_tokens ?? 0;
  if (textInput + imageInput !== input_tokens || imageOutput + textOutput !== output_tokens || !imageOutput) return;
  return Math.round(textInput * rates.textInput + imageInput * rates.imageInput + imageOutput * rates.imageOutput);
}
