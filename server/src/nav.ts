import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from './db.js';
import { currentUserId, nowIso, parseBody, sendError } from './http.js';

type NavGroupRow = {
  id: string;
  user_id: string;
  name: string;
  slug: string;
  color: string;
  sort_order: number;
  is_private: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

type NavLinkRow = {
  id: string;
  user_id: string;
  group_id: string;
  title: string;
  description: string;
  icon_type: string;
  icon_value: string;
  url: string;
  internal_url: string | null;
  prefer_internal: number;
  open_in_new_tab: number;
  is_private: number;
  sort_order: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

/**
 * 导航卡片地址仅允许 http/https，拒绝 javascript:/data:/file: 等主动内容或非网页协议。
 */
export function sanitizeNavUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  return parsed.toString();
}

const navUrlSchema = z
  .string()
  .trim()
  .min(1, '地址不能为空')
  .max(2048, '地址过长')
  .refine((value) => sanitizeNavUrl(value) !== null, '仅支持 http/https 地址');

const navUrlNullable = navUrlSchema.nullable();

const CreateGroupBody = z.object({
  name: z.string().trim().min(1, '分组名称不能为空').max(60, '分组名称过长'),
  slug: z.string().trim().regex(SLUG_RE, '标识仅支持小写字母、数字与连字符').optional(),
  color: z.string().trim().regex(COLOR_RE, '颜色需为 #RGB 或 #RRGGBB').optional(),
  sortOrder: z.number().int().min(0).optional(),
  isPrivate: z.boolean().optional(),
});

const UpdateGroupBody = z.object({
  name: z.string().trim().min(1, '分组名称不能为空').max(60, '分组名称过长').optional(),
  slug: z.string().trim().regex(SLUG_RE, '标识仅支持小写字母、数字与连字符').optional(),
  color: z.string().trim().regex(COLOR_RE, '颜色需为 #RGB 或 #RRGGBB').optional(),
  sortOrder: z.number().int().min(0).optional(),
  isPrivate: z.boolean().optional(),
});

const CreateLinkBody = z.object({
  groupId: z.string().min(1, '请选择分组'),
  title: z.string().trim().min(1, '卡片标题不能为空').max(80, '卡片标题过长'),
  description: z.string().max(300, '描述过长').optional(),
  iconType: z.string().trim().min(1).max(30).optional(),
  iconValue: z.string().max(200, '图标值过长').optional(),
  url: navUrlSchema,
  internalUrl: navUrlNullable.optional(),
  preferInternal: z.boolean().optional(),
  openInNewTab: z.boolean().optional(),
  isPrivate: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

const UpdateLinkBody = z.object({
  groupId: z.string().min(1).optional(),
  title: z.string().trim().min(1, '卡片标题不能为空').max(80, '卡片标题过长').optional(),
  description: z.string().max(300, '描述过长').optional(),
  iconType: z.string().trim().min(1).max(30).optional(),
  iconValue: z.string().max(200, '图标值过长').optional(),
  url: navUrlSchema.optional(),
  internalUrl: navUrlNullable.optional(),
  preferInternal: z.boolean().optional(),
  openInNewTab: z.boolean().optional(),
  isPrivate: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

const ReorderLinkGroup = z.object({
  groupId: z.string().min(1),
  ids: z.array(z.string().min(1)).max(500),
});

const ReorderBody = z.object({
  groups: z.array(z.string().min(1)).max(500).optional(),
  links: z.array(ReorderLinkGroup).max(500).optional(),
});

const ListLinksQuery = z.object({
  groupId: z.string().optional(),
  search: z.string().optional(),
});

function groupRowToDto(row: NavGroupRow, linkCount: number) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    color: row.color,
    sortOrder: row.sort_order,
    isPrivate: row.is_private === 1,
    linkCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function linkRowToDto(row: NavLinkRow) {
  return {
    id: row.id,
    groupId: row.group_id,
    title: row.title,
    description: row.description,
    iconType: row.icon_type,
    iconValue: row.icon_value,
    url: row.url,
    internalUrl: row.internal_url,
    preferInternal: row.prefer_internal === 1,
    openInNewTab: row.open_in_new_tab === 1,
    isPrivate: row.is_private === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getGroupRow(db: Db, userId: string, id: string): NavGroupRow | undefined {
  return db
    .prepare('SELECT * FROM nav_groups WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, userId) as NavGroupRow | undefined;
}

function getLinkRow(db: Db, userId: string, id: string): NavLinkRow | undefined {
  return db
    .prepare('SELECT * FROM nav_links WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, userId) as NavLinkRow | undefined;
}

function nextGroupSortOrder(db: Db, userId: string): number {
  const row = db
    .prepare(
      'SELECT COALESCE(MAX(sort_order), -1) AS max FROM nav_groups WHERE user_id = ? AND deleted_at IS NULL',
    )
    .get(userId) as { max: number };
  return row.max + 1;
}

function nextLinkSortOrder(db: Db, userId: string, groupId: string): number {
  const row = db
    .prepare(
      'SELECT COALESCE(MAX(sort_order), -1) AS max FROM nav_links WHERE user_id = ? AND group_id = ? AND deleted_at IS NULL',
    )
    .get(userId, groupId) as { max: number };
  return row.max + 1;
}

function defaultSlug(name: string, id: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (ascii && SLUG_RE.test(ascii)) return ascii;
  const suffix = id.replace(/[^a-zA-Z0-9]/g, '').slice(-8).toLowerCase();
  return `group-${suffix || 'nav'}`;
}

function linkCountsByGroup(db: Db, userId: string): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT group_id, COUNT(*) AS count FROM nav_links
       WHERE user_id = ? AND deleted_at IS NULL
       GROUP BY group_id`,
    )
    .all(userId) as Array<{ group_id: string; count: number }>;
  return new Map(rows.map((row) => [row.group_id, row.count]));
}

export function registerNavRoutes(app: FastifyInstance, { db }: { db: Db }): void {
  app.get('/api/nav/groups', async (request, reply) => {
    const userId = currentUserId(request);
    const rows = db
      .prepare(
        'SELECT * FROM nav_groups WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC',
      )
      .all(userId) as NavGroupRow[];
    const counts = linkCountsByGroup(db, userId);
    return reply.send({
      items: rows.map((row) => groupRowToDto(row, counts.get(row.id) ?? 0)),
    });
  });

  app.post('/api/nav/groups', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(CreateGroupBody, request.body, reply);
    if (!body) return;
    const now = nowIso();
    const id = `navgrp_${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO nav_groups
         (id, user_id, name, slug, color, sort_order, is_private, deleted_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(
      id,
      userId,
      body.name,
      body.slug ?? defaultSlug(body.name, id),
      body.color ?? '#4C7DF0',
      body.sortOrder ?? nextGroupSortOrder(db, userId),
      body.isPrivate ? 1 : 0,
      now,
      now,
    );
    const row = getGroupRow(db, userId, id);
    if (!row) return sendError(reply, 500, 'NAV_GROUP_CREATE_FAILED', '分组创建失败');
    return reply.code(201).send(groupRowToDto(row, 0));
  });

  app.patch('/api/nav/groups/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    if (!getGroupRow(db, userId, id)) {
      return sendError(reply, 404, 'NAV_GROUP_NOT_FOUND', '分组不存在');
    }
    const body = parseBody(UpdateGroupBody, request.body, reply);
    if (!body) return;
    if (Object.keys(body).length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供一个要修改的字段');
    }
    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.name !== undefined) {
      sets.push('name = ?');
      values.push(body.name);
    }
    if (body.slug !== undefined) {
      sets.push('slug = ?');
      values.push(body.slug);
    }
    if (body.color !== undefined) {
      sets.push('color = ?');
      values.push(body.color);
    }
    if (body.sortOrder !== undefined) {
      sets.push('sort_order = ?');
      values.push(body.sortOrder);
    }
    if (body.isPrivate !== undefined) {
      sets.push('is_private = ?');
      values.push(body.isPrivate ? 1 : 0);
    }
    sets.push('updated_at = ?');
    values.push(nowIso());
    db.prepare(`UPDATE nav_groups SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
      ...values,
      id,
      userId,
    );
    const row = getGroupRow(db, userId, id);
    if (!row) return sendError(reply, 404, 'NAV_GROUP_NOT_FOUND', '分组不存在');
    const counts = linkCountsByGroup(db, userId);
    return reply.send(groupRowToDto(row, counts.get(id) ?? 0));
  });

  app.delete('/api/nav/groups/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    if (!getGroupRow(db, userId, id)) {
      return sendError(reply, 404, 'NAV_GROUP_NOT_FOUND', '分组不存在');
    }
    const now = nowIso();
    const run = db.transaction(() => {
      db.prepare(
        'UPDATE nav_links SET deleted_at = ?, updated_at = ? WHERE user_id = ? AND group_id = ? AND deleted_at IS NULL',
      ).run(now, now, userId, id);
      db.prepare(
        'UPDATE nav_groups SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      ).run(now, now, id, userId);
    });
    run();
    return reply.code(204).send();
  });

  app.get('/api/nav/links', async (request, reply) => {
    const userId = currentUserId(request);
    const parsed = ListLinksQuery.safeParse(request.query);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数无效');
    }
    const query = parsed.data;
    const where = ['l.user_id = ?', 'l.deleted_at IS NULL', 'g.deleted_at IS NULL'];
    const params: unknown[] = [userId];
    if (query.groupId) {
      if (!getGroupRow(db, userId, query.groupId)) {
        return sendError(reply, 404, 'NAV_GROUP_NOT_FOUND', '分组不存在');
      }
      where.push('l.group_id = ?');
      params.push(query.groupId);
    }
    if (query.search && query.search.trim()) {
      const escaped = query.search.trim().replace(/[\\%_]/g, (match) => `\\${match}`);
      const pattern = `%${escaped}%`;
      where.push(
        "(l.title LIKE ? ESCAPE '\\' OR l.description LIKE ? ESCAPE '\\' OR l.url LIKE ? ESCAPE '\\')",
      );
      params.push(pattern, pattern, pattern);
    }
    const rows = db
      .prepare(
        `SELECT l.* FROM nav_links l
         JOIN nav_groups g ON g.id = l.group_id
         WHERE ${where.join(' AND ')}
         ORDER BY g.sort_order ASC, g.created_at ASC, l.sort_order ASC, l.created_at ASC`,
      )
      .all(...params) as NavLinkRow[];
    return reply.send({ items: rows.map(linkRowToDto), total: rows.length });
  });

  app.post('/api/nav/links', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(CreateLinkBody, request.body, reply);
    if (!body) return;
    if (!getGroupRow(db, userId, body.groupId)) {
      return sendError(reply, 400, 'NAV_GROUP_NOT_FOUND', '分组不存在');
    }
    const normalizedUrl = sanitizeNavUrl(body.url);
    if (!normalizedUrl) return sendError(reply, 400, 'INVALID_NAV_URL', '仅支持 http/https 地址');
    let normalizedInternal: string | null = null;
    if (body.internalUrl !== undefined && body.internalUrl !== null) {
      normalizedInternal = sanitizeNavUrl(body.internalUrl);
      if (!normalizedInternal) {
        return sendError(reply, 400, 'INVALID_NAV_URL', '内网地址仅支持 http/https 地址');
      }
    }
    const id = `navlnk_${crypto.randomUUID()}`;
    const now = nowIso();
    db.prepare(
      `INSERT INTO nav_links
         (id, user_id, group_id, title, description, icon_type, icon_value, url, internal_url,
          prefer_internal, open_in_new_tab, is_private, sort_order, deleted_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(
      id,
      userId,
      body.groupId,
      body.title,
      body.description ?? '',
      body.iconType ?? 'letter',
      body.iconValue ?? '',
      normalizedUrl,
      normalizedInternal,
      body.preferInternal ? 1 : 0,
      body.openInNewTab === false ? 0 : 1,
      body.isPrivate ? 1 : 0,
      body.sortOrder ?? nextLinkSortOrder(db, userId, body.groupId),
      now,
      now,
    );
    const row = getLinkRow(db, userId, id);
    if (!row) return sendError(reply, 500, 'NAV_LINK_CREATE_FAILED', '卡片创建失败');
    return reply.code(201).send(linkRowToDto(row));
  });

  app.patch('/api/nav/links/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    if (!getLinkRow(db, userId, id)) {
      return sendError(reply, 404, 'NAV_LINK_NOT_FOUND', '卡片不存在');
    }
    const body = parseBody(UpdateLinkBody, request.body, reply);
    if (!body) return;
    if (Object.keys(body).length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供一个要修改的字段');
    }
    if (body.groupId !== undefined && !getGroupRow(db, userId, body.groupId)) {
      return sendError(reply, 400, 'NAV_GROUP_NOT_FOUND', '分组不存在');
    }
    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.groupId !== undefined) {
      sets.push('group_id = ?');
      values.push(body.groupId);
    }
    if (body.title !== undefined) {
      sets.push('title = ?');
      values.push(body.title);
    }
    if (body.description !== undefined) {
      sets.push('description = ?');
      values.push(body.description);
    }
    if (body.iconType !== undefined) {
      sets.push('icon_type = ?');
      values.push(body.iconType);
    }
    if (body.iconValue !== undefined) {
      sets.push('icon_value = ?');
      values.push(body.iconValue);
    }
    if (body.url !== undefined) {
      const normalized = sanitizeNavUrl(body.url);
      if (!normalized) return sendError(reply, 400, 'INVALID_NAV_URL', '仅支持 http/https 地址');
      sets.push('url = ?');
      values.push(normalized);
    }
    if (body.internalUrl !== undefined) {
      let normalizedInternal: string | null = null;
      if (body.internalUrl !== null) {
        normalizedInternal = sanitizeNavUrl(body.internalUrl);
        if (!normalizedInternal) {
          return sendError(reply, 400, 'INVALID_NAV_URL', '内网地址仅支持 http/https 地址');
        }
      }
      sets.push('internal_url = ?');
      values.push(normalizedInternal);
    }
    if (body.preferInternal !== undefined) {
      sets.push('prefer_internal = ?');
      values.push(body.preferInternal ? 1 : 0);
    }
    if (body.openInNewTab !== undefined) {
      sets.push('open_in_new_tab = ?');
      values.push(body.openInNewTab ? 1 : 0);
    }
    if (body.isPrivate !== undefined) {
      sets.push('is_private = ?');
      values.push(body.isPrivate ? 1 : 0);
    }
    if (body.sortOrder !== undefined) {
      sets.push('sort_order = ?');
      values.push(body.sortOrder);
    }
    sets.push('updated_at = ?');
    values.push(nowIso());
    db.prepare(`UPDATE nav_links SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
      ...values,
      id,
      userId,
    );
    const row = getLinkRow(db, userId, id);
    if (!row) return sendError(reply, 404, 'NAV_LINK_NOT_FOUND', '卡片不存在');
    return reply.send(linkRowToDto(row));
  });

  app.delete('/api/nav/links/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    if (!getLinkRow(db, userId, id)) {
      return sendError(reply, 404, 'NAV_LINK_NOT_FOUND', '卡片不存在');
    }
    const now = nowIso();
    db.prepare(
      'UPDATE nav_links SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    ).run(now, now, id, userId);
    return reply.code(204).send();
  });

  app.post('/api/nav/reorder', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(ReorderBody, request.body, reply);
    if (!body) return;
    if (!body.groups && !body.links) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '请提供 groups 或 links 排序列表');
    }
    const run = db.transaction(() => {
      if (body.groups) {
        const updateGroup = db.prepare(
          'UPDATE nav_groups SET sort_order = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
        );
        const now = nowIso();
        body.groups?.forEach((groupId, index) => {
          const result = updateGroup.run(index, now, groupId, userId);
          if (result.changes === 0) throw new Error('NAV_GROUP_NOT_FOUND');
        });
      }
      if (body.links) {
        const updateLink = db.prepare(
          'UPDATE nav_links SET sort_order = ?, group_id = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
        );
        const now = nowIso();
        for (const group of body.links) {
          if (!getGroupRow(db, userId, group.groupId)) throw new Error('NAV_GROUP_NOT_FOUND');
          group.ids.forEach((linkId, index) => {
            const result = updateLink.run(index, group.groupId, now, linkId, userId);
            if (result.changes === 0) throw new Error('NAV_LINK_NOT_FOUND');
          });
        }
      }
    });
    try {
      run();
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message === 'NAV_GROUP_NOT_FOUND') {
        return sendError(reply, 400, 'NAV_GROUP_NOT_FOUND', '分组不存在');
      }
      if (message === 'NAV_LINK_NOT_FOUND') {
        return sendError(reply, 400, 'NAV_LINK_NOT_FOUND', '卡片不存在');
      }
      throw error;
    }
    const groups = db
      .prepare(
        'SELECT * FROM nav_groups WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC',
      )
      .all(userId) as NavGroupRow[];
    const links = db
      .prepare(
        `SELECT l.* FROM nav_links l
         JOIN nav_groups g ON g.id = l.group_id
         WHERE l.user_id = ? AND l.deleted_at IS NULL AND g.deleted_at IS NULL
         ORDER BY l.group_id ASC, l.sort_order ASC, l.created_at ASC`,
      )
      .all(userId) as NavLinkRow[];
    return reply.send({
      groups: groups.map((row) => groupRowToDto(row, links.filter((link) => link.group_id === row.id).length)),
      links: links.map(linkRowToDto),
    });
  });
}
