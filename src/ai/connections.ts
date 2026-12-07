import { randomUUID } from 'node:crypto';
import { getDb } from '../db/db.js';
import { openAiApiKey, sealAiApiKey } from '../storage/sourceSecrets.js';
import type { AiConnection } from '../types/aiImages.js';
import { storedOpenAiApiKey, type AiConnectionInput } from './config.js';

type ConnectionRow = Omit<AiConnection, 'monthlyLimit' | 'retentionDays' | 'requestsThisMonth' | 'estimatedCostUsd' | 'costedRequestsThisMonth'> & {
  api_key: string; monthly_limit: number; retention_days: number; credential_revision: string;
};

export function usageMonth(date = new Date()) {
  return date.toISOString().slice(0, 7);
}

export function getAiConnection(id: string) {
  return getDb().prepare('SELECT * FROM ai_connections WHERE id = ?').get(id) as ConnectionRow | undefined;
}

export function readAiApiKey(connection: ConnectionRow) {
  const key = openAiApiKey(connection.id, JSON.parse(connection.api_key));
  const parsed = storedOpenAiApiKey.safeParse(key);
  if (!parsed.success) throw new Error('Invalid saved OpenAI API key');
  return parsed.data;
}

function publicConnection(row: ConnectionRow, month = usageMonth()): AiConnection {
  const usage = getDb().prepare('SELECT requests, estimated_cost_microusd, costed_requests FROM ai_usage WHERE connection_id = ? AND month = ?')
    .get(row.id, month) as { requests: number; estimated_cost_microusd: number; costed_requests: number } | undefined;
  return { id: row.id, name: row.name, provider: row.provider, model: row.model, quality: row.quality,
    monthlyLimit: row.monthly_limit, retentionDays: row.retention_days, requestsThisMonth: usage?.requests ?? 0,
    estimatedCostUsd: (usage?.estimated_cost_microusd ?? 0) / 1_000_000,
    costedRequestsThisMonth: usage?.costed_requests ?? 0 };
}

export function listAiConnections() {
  const month = usageMonth();
  return (getDb().prepare('SELECT * FROM ai_connections ORDER BY name, id').all() as ConnectionRow[])
    .map(row => publicConnection(row, month));
}

export function saveAiConnection(input: AiConnectionInput, existing?: ConnectionRow) {
  const id = existing?.id ?? randomUUID();
  const apiKey = input.apiKey ? JSON.stringify(sealAiApiKey(id, input.apiKey)) : existing?.api_key;
  if (!apiKey) throw new Error('Enter an OpenAI API key');
  const retentionDays = input.retentionDays ?? existing?.retention_days ?? 0;
  const db = getDb();
  db.transaction(() => {
    db.prepare(`
      INSERT INTO ai_connections (id, name, provider, api_key, model, quality, monthly_limit, retention_days)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, api_key = excluded.api_key,
        model = excluded.model, quality = excluded.quality, monthly_limit = excluded.monthly_limit,
        retention_days = excluded.retention_days
    `).run(id, input.name, input.provider, apiKey, input.model, input.quality, input.monthlyLimit, retentionDays);
    if (existing && existing.retention_days !== retentionDays) {
      db.prepare('UPDATE ai_image_archive SET retention_days = ? WHERE connection_id = ?').run(retentionDays, id);
      db.prepare('UPDATE ai_image_attempts SET archive_retention_days = ? WHERE archive_connection_id = ?').run(retentionDays, id);
    }
  }).immediate();
  return publicConnection(getAiConnection(id)!);
}

export function deleteAiConnection(id: string) {
  return getDb().prepare('DELETE FROM ai_connections WHERE id = ?').run(id).changes > 0;
}
