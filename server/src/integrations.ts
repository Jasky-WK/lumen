import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from './db.js';
import { currentUserId, nowIso, parseBody, sendError } from './http.js';
import { parseJsonObject } from './http.js';

const LUMO_CONTRACT_FIELDS = [
  'account_id',
  'category_id',
  'amount_minor',
  'currency',
  'occurred_at',
  'note',
  'is_recurring',
] as const;

const LUMO_BOUNDARY = {
  provider: 'lumo',
  status: 'reserved',
  available: false,
  syncEnabled: false,
  boundary:
    'V1 仅提供 Lumo 记账扩展入口与接口契约，不读取 Lumo 工程或账本文件，不传输、不写入任何账目数据；账目数据不得进入 Today 统计或订阅汇总。',
  unavailableReason: 'Lumo 只读同步将在 V2 提供，需先完成权限说明与数据最小化评审。',
  syncEndpoint: 'POST /api/integrations/lumo/sync',
  contract: {
    direction: 'readonly' as const,
    fields: LUMO_CONTRACT_FIELDS,
    description: '未来仅用于只读摘要展示的分类、账户与周期账单字段契约。',
  },
};

const LumoConfig = z
  .object({
    exportFormat: z.enum(['json', 'csv']).nullable().optional(),
    sourceNote: z.string().max(200, '说明过长').optional(),
    syncEnabled: z.literal(false, 'V1 不提供同步，不能启用 syncEnabled').optional(),
  })
  .strict();

const UpdateIntegrationsBody = z
  .object({
    provider: z.literal('lumo', 'V1 仅支持 lumo 集成入口').optional(),
    config: LumoConfig.optional(),
  })
  .strict();

type IntegrationRow = {
  id: string;
  user_id: string;
  provider: string;
  status: string;
  config_json: string;
  last_sync_at: string | null;
  created_at: string;
  updated_at: string;
};

function ensureLumo(db: Db, userId: string): IntegrationRow {
  const existing = db
    .prepare('SELECT * FROM integrations WHERE user_id = ? AND provider = ?')
    .get(userId, 'lumo') as IntegrationRow | undefined;
  if (existing) return existing;
  const now = nowIso();
  db.prepare(
    `INSERT INTO integrations (id, user_id, provider, status, config_json, last_sync_at, created_at, updated_at)
     VALUES (?, ?, 'lumo', 'reserved', '{}', NULL, ?, ?)`,
  ).run(`int_lumo_${userId}`, userId, now, now);
  return db
    .prepare('SELECT * FROM integrations WHERE user_id = ? AND provider = ?')
    .get(userId, 'lumo') as IntegrationRow;
}

function integrationDto(row: IntegrationRow) {
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    config: parseJsonObject(row.config_json),
    lastSyncAt: row.last_sync_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    available: LUMO_BOUNDARY.available,
    syncEnabled: LUMO_BOUNDARY.syncEnabled,
    boundary: LUMO_BOUNDARY.boundary,
    unavailableReason: LUMO_BOUNDARY.unavailableReason,
    syncEndpoint: LUMO_BOUNDARY.syncEndpoint,
    contract: LUMO_BOUNDARY.contract,
  };
}

export function registerIntegrationRoutes(app: FastifyInstance, { db }: { db: Db }): void {
  app.get('/api/integrations', async (request, reply) => {
    const userId = currentUserId(request);
    const row = ensureLumo(db, userId);
    return reply.send({ items: [integrationDto(row)] });
  });

  app.patch('/api/integrations', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(UpdateIntegrationsBody, request.body, reply);
    if (!body) return;
    const hasConfig = body.config && Object.keys(body.config).length > 0;
    if (!hasConfig) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供要更新的配置项');
    }
    const row = ensureLumo(db, userId);
    const existing = parseJsonObject(row.config_json);
    const merged: Record<string, unknown> = { ...existing };
    for (const [key, value] of Object.entries(body.config ?? {})) {
      if (value === undefined) continue;
      merged[key] = value;
    }
    const now = nowIso();
    db.prepare(
      `UPDATE integrations SET config_json = ?, status = 'reserved', updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(JSON.stringify(merged), now, row.id, userId);
    const updated = db
      .prepare('SELECT * FROM integrations WHERE id = ? AND user_id = ?')
      .get(row.id, userId) as IntegrationRow;
    return reply.send(integrationDto(updated));
  });

  app.post('/api/integrations/lumo/sync', async (_request, reply) => {
    return sendError(
      reply,
      501,
      'NOT_IMPLEMENTED',
      'Lumo 只读同步将在 V2 提供；V1 仅保留接口契约，不读取、不写入任何账目数据',
    );
  });
}
