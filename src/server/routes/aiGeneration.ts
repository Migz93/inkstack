import { hasActiveImageRequest } from '../../ai/imageState.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { getOpenAiPriceCatalog } from '../../ai/openaiPricing.js';
import { readResponseText } from '../../ai/remoteData.js';
import { getAiCostDisplay } from '../../ai/currency.js';
import { getSetting, setSetting } from '../../db/repos/settingsRepo.js';
import { aiConnectionInput, artworkConfig } from '../../ai/config.js';
import { deleteAiConnection, getAiConnection, listAiConnections, readAiApiKey, saveAiConnection } from '../../ai/connections.js';
import { getAllSources } from '../../db/repos/sourcesRepo.js';
import { aiArtworkId, aiCostCurrencies, aiRemixId, openAiImageModelId, type OpenAiPriceCatalog } from '../../types/aiImages.js';
import { AiCredentialError } from '../../storage/sourceSecrets.js';

export const aiGenerationRouter = Router();

const modelLookup = z.object({
  connectionId: z.string().min(1).max(128).optional(),
  apiKey: z.string().trim().max(1024).optional(),
});
const modelList = z.object({ data: z.array(z.object({ id: z.string() })) });

const currencyInput = z.object({ currency: z.enum(aiCostCurrencies) });

aiGenerationRouter.get('/cost-display', async (_req, res) => {
  res.json(await getAiCostDisplay(getSetting('aiCostCurrency')));
});

aiGenerationRouter.put('/cost-display', async (req, res) => {
  const input = currencyInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Choose a supported display currency' });
  setSetting('aiCostCurrency', input.data.currency);
  res.json(await getAiCostDisplay(input.data.currency));
});

aiGenerationRouter.get('/openai/prices', async (_req, res) => {
  const catalog = await getOpenAiPriceCatalog();
  const result: OpenAiPriceCatalog = {
    source: catalog.source,
    bundledModels: catalog.bundledModels,
    imageOutputUsdPerMillion: Object.fromEntries([...catalog.rates].map(([model, rates]) => [model, rates.imageOutput])),
  };
  res.json(result);
});

aiGenerationRouter.post('/openai/models', rateLimit({ windowMs: 60_000, limit: 20 }), async (req, res) => {
  const input = modelLookup.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter a valid OpenAI project API key' });
  const { connectionId, apiKey } = input.data;
  try {
    const connection = !apiKey && connectionId ? getAiConnection(connectionId) : undefined;
    const key = apiKey || (connection ? readAiApiKey(connection) : undefined);
    if (!key) return res.status(400).json({ error: 'Enter an OpenAI project API key to look up models' });
    const response = await fetch('https://api.openai.com/v1/models', {
      headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(8_000),
    });
    const { data } = modelList.parse(JSON.parse(await readResponseText(response, 1024 * 1024)));
    const ids = data.map(model => model.id).filter(id => id.length <= 100 && openAiImageModelId.test(id));
    res.json([...new Set(ids)].sort((a, b) => b.localeCompare(a, 'en', { numeric: true })));
  } catch {
    res.status(502).json({ error: 'Could not load models from OpenAI. Check that the key can list models.' });
  }
});

aiGenerationRouter.get('/connections', (_req, res) => {
  res.json(listAiConnections());
});

aiGenerationRouter.post('/connections', (req, res) => {
  const input = aiConnectionInput.safeParse(req.body);
  if (!input.success || !input.data.apiKey) {
    return res.status(400).json({ error: 'Enter an OpenAI API key and valid connection settings' });
  }
  try {
    res.status(201).json(saveAiConnection(input.data));
  } catch (error) {
    if (!(error instanceof AiCredentialError)) throw error;
    res.status(400).json({ error: error.message });
  }
});

aiGenerationRouter.put('/connections/:id', (req, res) => {
  const input = aiConnectionInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Enter valid connection settings' });
  const connection = getAiConnection(req.params.id);
  if (!connection) return res.status(404).json({ error: 'AI connection not found' });
  try {
    res.json(saveAiConnection(input.data, connection));
  } catch (error) {
    if (!(error instanceof AiCredentialError)) throw error;
    res.status(400).json({ error: error.message });
  }
});

aiGenerationRouter.delete('/connections/:id', (req, res) => {
  const id = req.params.id;
  const used = getAllSources().some(source => {
    if (source.providerId !== aiArtworkId && source.providerId !== aiRemixId) return false;
    const config = artworkConfig.safeParse(source.config);
    return config.success && config.data.connectionId === id;
  });
  if (used) return res.status(409).json({ error: 'Change or remove the sources using this connection first' });
  if (hasActiveImageRequest({ connectionId: id })) {
    return res.status(409).json({ error: 'Wait for this connection’s image requests to finish before removing it' });
  }
  if (!deleteAiConnection(id)) return res.status(404).json({ error: 'AI connection not found' });
  res.json({ success: true });
});
