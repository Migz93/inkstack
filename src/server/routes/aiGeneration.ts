import { Router } from 'express';
import { aiConnectionInput, artworkConfig } from '../../ai/config.js';
import { deleteAiConnection, getAiConnection, listAiConnections, saveAiConnection } from '../../ai/connections.js';
import { getAllSources } from '../../db/repos/sourcesRepo.js';
import { aiArtworkId, aiRemixId } from '../../types/aiImages.js';
import { AiCredentialError } from '../../storage/sourceSecrets.js';

export const aiGenerationRouter = Router();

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
  if (!deleteAiConnection(id)) return res.status(404).json({ error: 'AI connection not found' });
  res.json({ success: true });
});
