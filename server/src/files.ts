import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyReply } from 'fastify';
import fastifyMultipart from '@fastify/multipart';
import { ResizeFit, Transformer } from '@napi-rs/image';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { currentUserId, nowIso, parseBody, sendError } from './http.js';
import {
  getDefaultSensitivity,
  getEffectiveMaxUploadBytes,
  isFileThumbnailsEnabled,
} from './settings.js';

const MAX_THUMBNAIL_SOURCE_BYTES = 64 * 1024 * 1024;

const DEFAULT_MAX_CONCURRENT_UPLOADS = 3;
const THUMBNAIL_MAX_EDGE = 1600;

type FolderRow = {
  id: string;
  user_id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  deleted_at: string | null;
  created_at: string;
};

type FileRow = {
  id: string;
  user_id: string;
  folder_id: string | null;
  original_name: string;
  stored_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  thumb_path: string | null;
  description: string;
  is_favorite: number;
  sensitivity: 'normal' | 'private';
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

type TagDto = { id: string; name: string; color: string };

type PreviewInfo = {
  kind: 'image' | 'pdf' | 'text';
  mime: string;
};

export type DiskDecision = 'ok' | 'warn' | 'reject';

/** 磁盘水位策略：可用空间 <5% 拒绝上传，<15% 告警，其余正常。 */
export function diskSpaceDecision(freeRatio: number): DiskDecision {
  if (!Number.isFinite(freeRatio)) return 'ok';
  if (freeRatio < 0.05) return 'reject';
  if (freeRatio < 0.15) return 'warn';
  return 'ok';
}

async function getStorageStatus(filesDir: string): Promise<{ freeRatio: number; decision: DiskDecision }> {
  try {
    const stats = await fs.promises.statfs(filesDir);
    const total = stats.blocks * stats.bsize;
    const available = stats.bavail * stats.bsize;
    const freeRatio = total > 0 ? available / total : 1;
    return { freeRatio, decision: diskSpaceDecision(freeRatio) };
  } catch {
    return { freeRatio: 1, decision: 'ok' };
  }
}

export function sanitizeOriginalName(input: string): string {
  const cleaned = input.replace(/[\u0000-\u001F\u007F]/g, '');
  const normalized = cleaned.replace(/\\/g, '/');
  const base = path.posix.basename(normalized).trim();
  if (!base || base === '.' || base === '..') return 'file';
  return base.slice(0, 255);
}

function contentDisposition(kind: 'attachment' | 'inline', filename: string): string {
  const ascii = filename
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\;]/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function extOf(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot === filename.length - 1) return '';
  return filename.slice(dot + 1).toLowerCase();
}

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');

export function detectPreview(originalName: string, head: Buffer): PreviewInfo | null {
  const ext = extOf(originalName);
  if ((ext === 'jpg' || ext === 'jpeg') && head.subarray(0, 3).equals(JPEG_MAGIC)) {
    return { kind: 'image', mime: 'image/jpeg' };
  }
  if (ext === 'png' && head.subarray(0, 8).equals(PNG_MAGIC)) {
    return { kind: 'image', mime: 'image/png' };
  }
  if (
    ext === 'webp' &&
    head.length >= 12 &&
    head.subarray(0, 4).toString('ascii') === 'RIFF' &&
    head.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { kind: 'image', mime: 'image/webp' };
  }
  if (ext === 'pdf' && head.subarray(0, 5).equals(PDF_MAGIC)) {
    return { kind: 'pdf', mime: 'application/pdf' };
  }
  if (ext === 'txt') return { kind: 'text', mime: 'text/plain' };
  if (ext === 'md' || ext === 'markdown') return { kind: 'text', mime: 'text/markdown' };
  return null;
}

function previewKindFromMime(mime: string): 'image' | 'pdf' | 'text' | null {
  if (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp') return 'image';
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'text/plain' || mime === 'text/markdown') return 'text';
  return null;
}

async function readHead(filePath: string, length = 16): Promise<Buffer> {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function getFolderRow(db: Db, userId: string, id: string): FolderRow | undefined {
  return db
    .prepare('SELECT * FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, userId) as FolderRow | undefined;
}

function getFileRow(db: Db, userId: string, id: string): FileRow | undefined {
  return db
    .prepare('SELECT * FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, userId) as FileRow | undefined;
}

function getTagRow(db: Db, userId: string, id: string): { id: string } | undefined {
  return db.prepare('SELECT id FROM tags WHERE id = ? AND user_id = ?').get(id, userId) as
    | { id: string }
    | undefined;
}

function validateTagIds(db: Db, userId: string, tagIds: string[]): boolean {
  if (tagIds.length === 0) return true;
  const unique = Array.from(new Set(tagIds));
  const placeholders = unique.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id FROM tags WHERE user_id = ? AND id IN (${placeholders})`)
    .all(userId, ...unique) as Array<{ id: string }>;
  return rows.length === unique.length;
}

function replaceFileTags(db: Db, userId: string, fileId: string, tagIds: string[]): void {
  const owner = db.prepare('SELECT id FROM files WHERE id = ? AND user_id = ?').get(fileId, userId);
  if (!owner) return;
  db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(fileId);
  const insert = db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)');
  for (const tagId of new Set(tagIds)) insert.run(fileId, tagId);
}

function loadTagsByFile(db: Db, userId: string): Map<string, TagDto[]> {
  const rows = db
    .prepare(
      `SELECT ft.file_id AS file_id, tg.id AS id, tg.name AS name, tg.color AS color
       FROM file_tags ft
       JOIN tags tg ON tg.id = ft.tag_id
       JOIN files f ON f.id = ft.file_id
       WHERE f.user_id = ? AND f.deleted_at IS NULL
       ORDER BY tg.name ASC, tg.created_at ASC`,
    )
    .all(userId) as Array<{ file_id: string; id: string; name: string; color: string }>;
  const map = new Map<string, TagDto[]>();
  for (const row of rows) {
    const list = map.get(row.file_id) ?? [];
    list.push({ id: row.id, name: row.name, color: row.color });
    map.set(row.file_id, list);
  }
  return map;
}

function fileRowToDto(row: FileRow, tagsByFile: Map<string, TagDto[]>) {
  const previewKind = previewKindFromMime(row.mime_type);
  return {
    id: row.id,
    folderId: row.folder_id,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    hasThumbnail: Boolean(row.thumb_path),
    thumbUrl: row.thumb_path ? `/api/files/${row.id}/thumbnail` : null,
    previewable: previewKind !== null,
    previewKind,
    description: row.description,
    isFavorite: row.is_favorite === 1,
    sensitivity: row.sensitivity,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    tags: tagsByFile.get(row.id) ?? [],
  };
}

function getFileDetail(db: Db, userId: string, id: string) {
  const row = getFileRow(db, userId, id);
  if (!row) return null;
  return fileRowToDto(row, loadTagsByFile(db, userId));
}

function folderRowToDto(row: FolderRow, fileCount: number, childCount: number) {
  return {
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    sortOrder: row.sort_order,
    fileCount,
    childCount,
    createdAt: row.created_at,
  };
}

function getFolderDetail(db: Db, userId: string, id: string) {
  const row = getFolderRow(db, userId, id);
  if (!row) return null;
  const files = db
    .prepare(
      'SELECT COUNT(*) AS count FROM files WHERE user_id = ? AND folder_id = ? AND deleted_at IS NULL',
    )
    .get(userId, id) as { count: number };
  const children = db
    .prepare(
      'SELECT COUNT(*) AS count FROM folders WHERE user_id = ? AND parent_id = ? AND deleted_at IS NULL',
    )
    .get(userId, id) as { count: number };
  return folderRowToDto(row, files.count, children.count);
}

function folderWouldCycle(db: Db, userId: string, folderId: string, newParentId: string): boolean {
  let cursor: string | null = newParentId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === folderId) return true;
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    const row = db
      .prepare('SELECT parent_id FROM folders WHERE id = ? AND user_id = ?')
      .get(cursor, userId) as { parent_id: string | null } | undefined;
    cursor = row?.parent_id ?? null;
  }
  return false;
}

function nextFolderSortOrder(db: Db, userId: string, parentId: string | null): number {
  const row =
    parentId === null
      ? (db
          .prepare(
            'SELECT COALESCE(MAX(sort_order), -1) AS max FROM folders WHERE user_id = ? AND parent_id IS NULL AND deleted_at IS NULL',
          )
          .get(userId) as { max: number })
      : (db
          .prepare(
            'SELECT COALESCE(MAX(sort_order), -1) AS max FROM folders WHERE user_id = ? AND parent_id = ? AND deleted_at IS NULL',
          )
          .get(userId, parentId) as { max: number });
  return row.max + 1;
}

function safeChildPath(rootDir: string, name: string): string {
  if (!name || name !== path.basename(name)) throw new Error('非法文件名');
  const root = path.resolve(rootDir);
  const resolved = path.resolve(root, name);
  if (!resolved.startsWith(root + path.sep)) throw new Error('非法文件路径');
  return resolved;
}

class UploadTooLargeError extends Error {
  code = 'UPLOAD_TOO_LARGE_SETTING';
  constructor() {
    super('UPLOAD_TOO_LARGE_SETTING');
  }
}

function isUploadTooLargeError(error: unknown): boolean {
  let cursor: unknown = error;
  for (let depth = 0; depth < 4 && cursor; depth += 1) {
    if (cursor instanceof UploadTooLargeError) return true;
    if (
      typeof cursor === 'object' &&
      (cursor as { code?: string }).code === 'UPLOAD_TOO_LARGE_SETTING'
    ) {
      return true;
    }
    cursor = typeof cursor === 'object' ? (cursor as { cause?: unknown }).cause : undefined;
  }
  return false;
}

function isTooLargeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: string }).code ?? '';
  const name = (error as { name?: string }).name ?? '';
  return (
    code === 'FST_REQ_FILE_TOO_LARGE' ||
    code === 'FST_FILES_LIMIT' ||
    name === 'RequestFileTooLargeError' ||
    name === 'FilesLimitError'
  );
}

const CreateFolderBody = z.object({
  name: z.string().trim().min(1, '文件夹名称不能为空').max(80, '文件夹名称过长'),
  parentId: z.string().nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

const UpdateFolderBody = z.object({
  name: z.string().trim().min(1, '文件夹名称不能为空').max(80, '文件夹名称过长').optional(),
  parentId: z.string().nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

const UpdateFileBody = z.object({
  originalName: z.string().trim().min(1, '文件名不能为空').max(255, '文件名过长').optional(),
  folderId: z.string().nullable().optional(),
  description: z.string().max(2000, '描述过长').optional(),
  isFavorite: z.boolean().optional(),
  sensitivity: z.enum(['normal', 'private']).optional(),
});

const MoveFileBody = z.object({
  folderId: z.string().nullable(),
});

const UpdateFileTagsBody = z.object({
  tagIds: z.array(z.string().min(1)).max(100),
});

const ListFoldersQuery = z.object({});

const ListFilesQuery = z.object({
  folderId: z.string().optional(),
  tagId: z.string().optional(),
  search: z.string().optional(),
  favorite: z.string().optional(),
  sensitivity: z.enum(['normal', 'private']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  page_size: z.coerce.number().int().min(1).max(200).optional(),
});

function parseBooleanField(value: string | undefined): boolean {
  if (!value) return false;
  return value === '1' || value.toLowerCase() === 'true' || value.toLowerCase() === 'yes';
}

export async function registerFileRoutes(
  app: FastifyInstance,
  { db, config }: { db: Db; config: AppConfig },
): Promise<void> {
  await app.register(fastifyMultipart, {
    limits: {
      fieldNameSize: 100,
      fieldSize: 1024 * 1024,
      fields: 20,
      fileSize: config.maxUploadBytes,
      files: 1,
      parts: 25,
    },
  });

  let activeUploads = 0;

  // ---------- Folders ----------
  app.get('/api/folders', async (request, reply) => {
    const userId = currentUserId(request);
    const parsed = ListFoldersQuery.safeParse(request.query);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数无效');
    }
    const rows = db
      .prepare(
        'SELECT * FROM folders WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC',
      )
      .all(userId) as FolderRow[];
    const fileCounts = db
      .prepare(
        `SELECT folder_id, COUNT(*) AS count FROM files
         WHERE user_id = ? AND deleted_at IS NULL AND folder_id IS NOT NULL
         GROUP BY folder_id`,
      )
      .all(userId) as Array<{ folder_id: string; count: number }>;
    const childCounts = db
      .prepare(
        `SELECT parent_id, COUNT(*) AS count FROM folders
         WHERE user_id = ? AND deleted_at IS NULL AND parent_id IS NOT NULL
         GROUP BY parent_id`,
      )
      .all(userId) as Array<{ parent_id: string; count: number }>;
    const fileMap = new Map(fileCounts.map((row) => [row.folder_id, row.count]));
    const childMap = new Map(childCounts.map((row) => [row.parent_id, row.count]));
    return reply.send({
      items: rows.map((row) =>
        folderRowToDto(row, fileMap.get(row.id) ?? 0, childMap.get(row.id) ?? 0),
      ),
    });
  });

  app.post('/api/folders', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(CreateFolderBody, request.body, reply);
    if (!body) return;
    const parentId = body.parentId ?? null;
    if (parentId !== null && !getFolderRow(db, userId, parentId)) {
      return sendError(reply, 400, 'FOLDER_NOT_FOUND', '父文件夹不存在');
    }
    const id = `folder_${crypto.randomUUID()}`;
    const now = nowIso();
    const sortOrder = body.sortOrder ?? nextFolderSortOrder(db, userId, parentId);
    db.prepare(
      'INSERT INTO folders (id, user_id, parent_id, name, sort_order, deleted_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)',
    ).run(id, userId, parentId, body.name, sortOrder, now);
    const detail = getFolderDetail(db, userId, id);
    if (!detail) return sendError(reply, 500, 'FOLDER_CREATE_FAILED', '文件夹创建失败');
    return reply.code(201).send(detail);
  });

  app.patch('/api/folders/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getFolderRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'FOLDER_NOT_FOUND', '文件夹不存在');
    const body = parseBody(UpdateFolderBody, request.body, reply);
    if (!body) return;
    if (Object.keys(body).length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供一个要修改的字段');
    }
    if (body.parentId !== undefined && body.parentId !== null) {
      if (!getFolderRow(db, userId, body.parentId)) {
        return sendError(reply, 400, 'FOLDER_NOT_FOUND', '父文件夹不存在');
      }
      if (body.parentId === id || folderWouldCycle(db, userId, id, body.parentId)) {
        return sendError(reply, 400, 'FOLDER_CYCLE', '不能将文件夹移动到自身或其后代下');
      }
    }
    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.name !== undefined) {
      sets.push('name = ?');
      values.push(body.name);
    }
    if (body.parentId !== undefined) {
      sets.push('parent_id = ?');
      values.push(body.parentId);
    }
    if (body.sortOrder !== undefined) {
      sets.push('sort_order = ?');
      values.push(body.sortOrder);
    }
    db.prepare(`UPDATE folders SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
      ...values,
      id,
      userId,
    );
    const detail = getFolderDetail(db, userId, id);
    if (!detail) return sendError(reply, 404, 'FOLDER_NOT_FOUND', '文件夹不存在');
    return reply.send(detail);
  });

  app.delete('/api/folders/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getFolderRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'FOLDER_NOT_FOUND', '文件夹不存在');
    const childFolders = db
      .prepare(
        'SELECT COUNT(*) AS count FROM folders WHERE user_id = ? AND parent_id = ? AND deleted_at IS NULL',
      )
      .get(userId, id) as { count: number };
    const childFiles = db
      .prepare(
        'SELECT COUNT(*) AS count FROM files WHERE user_id = ? AND folder_id = ? AND deleted_at IS NULL',
      )
      .get(userId, id) as { count: number };
    if (childFolders.count > 0 || childFiles.count > 0) {
      return sendError(reply, 409, 'FOLDER_NOT_EMPTY', '文件夹非空，请先移动或删除其中内容');
    }
    db.prepare('UPDATE folders SET deleted_at = ? WHERE id = ? AND user_id = ?').run(
      nowIso(),
      id,
      userId,
    );
    return reply.code(204).send();
  });

  // ---------- Files ----------
  app.get('/api/files', async (request, reply) => {
    const userId = currentUserId(request);
    const parsed = ListFilesQuery.safeParse(request.query);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数无效');
    }
    const query = parsed.data;
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? query.page_size ?? 50;

    const where: string[] = ['user_id = ?', 'deleted_at IS NULL'];
    const params: unknown[] = [userId];
    if (query.folderId !== undefined && query.folderId !== '') {
      if (query.folderId === 'root' || query.folderId === 'none') {
        where.push('folder_id IS NULL');
      } else {
        if (!getFolderRow(db, userId, query.folderId)) {
          return sendError(reply, 404, 'FOLDER_NOT_FOUND', '文件夹不存在');
        }
        where.push('folder_id = ?');
        params.push(query.folderId);
      }
    }
    if (query.tagId) {
      if (!getTagRow(db, userId, query.tagId)) {
        return sendError(reply, 404, 'TAG_NOT_FOUND', '标签不存在');
      }
      where.push('EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = files.id AND ft.tag_id = ?)');
      params.push(query.tagId);
    }
    if (query.search && query.search.trim()) {
      const escaped = query.search.trim().replace(/[\\%_]/g, (match) => `\\${match}`);
      const pattern = `%${escaped}%`;
      where.push(
        "(original_name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')",
      );
      params.push(pattern, pattern);
    }
    if (query.favorite && parseBooleanField(query.favorite)) {
      where.push('is_favorite = 1');
    }
    if (query.sensitivity) {
      where.push('sensitivity = ?');
      params.push(query.sensitivity);
    }
    const whereSql = where.join(' AND ');
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS count FROM files WHERE ${whereSql}`)
      .get(...params) as { count: number };
    const rows = db
      .prepare(
        `SELECT * FROM files WHERE ${whereSql}
         ORDER BY updated_at DESC, created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as FileRow[];
    const tagsByFile = loadTagsByFile(db, userId);
    return reply.send({
      items: rows.map((row) => fileRowToDto(row, tagsByFile)),
      total: totalRow.count,
      page,
      pageSize,
      hasMore: page * pageSize < totalRow.count,
    });
  });

  app.post('/api/files', async (request, reply) => {
    const userId = currentUserId(request);
    if (!request.isMultipart()) {
      return sendError(reply, 400, 'INVALID_CONTENT_TYPE', '请使用 multipart/form-data 上传文件');
    }
    if (activeUploads >= DEFAULT_MAX_CONCURRENT_UPLOADS) {
      return sendError(reply, 429, 'UPLOAD_BUSY', '同时上传的文件过多，请稍后重试');
    }
    const storage = await getStorageStatus(config.filesDir);
    if (storage.decision === 'reject') {
      return sendError(reply, 507, 'STORAGE_LOW', '服务器磁盘空间不足（可用空间低于 5%），暂时无法上传');
    }
    if (storage.decision === 'warn') {
      reply.header('X-Storage-Warning', 'low-disk');
    }

    activeUploads += 1;
    const maxUploadBytes = getEffectiveMaxUploadBytes(db, config);
    const thumbnailsEnabled = isFileThumbnailsEnabled(db);
    const defaultSensitivity = getDefaultSensitivity(db);
    let tempPath: string | null = null;
    let finalPath: string | null = null;
    let thumbPath: string | null = null;
    try {
      const fields: Record<string, string> = {};
      let uploaded: {
        originalName: string;
        tempPath: string;
        sizeBytes: number;
        sha256: string;
        storedName: string;
      } | null = null;

      try {
        for await (const part of request.parts()) {
          if (part.type === 'file') {
            if (uploaded) {
              part.file.resume();
              continue;
            }
            const originalName = sanitizeOriginalName(part.filename ?? '');
            const storedName = crypto.randomUUID();
            const candidateTemp = path.join(config.filesDir, `.tmp-${storedName}`);
            tempPath = candidateTemp;
            const hash = crypto.createHash('sha256');
            let sizeBytes = 0;
            const meter = new Transform({
              transform(chunk: Buffer, _encoding, callback) {
                sizeBytes += chunk.length;
                if (sizeBytes > maxUploadBytes) {
                  callback(new UploadTooLargeError());
                  return;
                }
                hash.update(chunk);
                callback(null, chunk);
              },
            });
            await pipeline(part.file, meter, fs.createWriteStream(candidateTemp, { flags: 'wx' }));
            if (part.file.truncated) {
              await fs.promises.rm(candidateTemp, { force: true });
              tempPath = null;
              return sendError(
                reply,
                413,
                'FILE_TOO_LARGE',
                `单个文件不能超过 ${Math.round(maxUploadBytes / 1024 / 1024)} MB`,
              );
            }
            uploaded = {
              originalName,
              tempPath: candidateTemp,
              sizeBytes,
              sha256: hash.digest('hex'),
              storedName,
            };
          } else {
            const value = typeof part.value === 'string' ? part.value : String(part.value);
            fields[part.fieldname] = value;
          }
        }
      } catch (error) {
        if (tempPath) {
          await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
          tempPath = null;
        }
        if (isUploadTooLargeError(error)) {
          return sendError(
            reply,
            413,
            'FILE_TOO_LARGE',
            `单个文件不能超过 ${Math.round(maxUploadBytes / 1024 / 1024)} MB`,
          );
        }
        if (isTooLargeError(error)) {
          return sendError(
            reply,
            413,
            'FILE_TOO_LARGE',
            `单个文件不能超过 ${Math.round(maxUploadBytes / 1024 / 1024)} MB`,
          );
        }
        return sendError(reply, 400, 'UPLOAD_FAILED', '文件上传失败，请重试');
      }

      if (!uploaded) {
        return sendError(reply, 400, 'FILE_REQUIRED', '请选择要上传的文件');
      }

      // 字段校验
      let folderId: string | null = null;
      if (fields.folderId && fields.folderId.trim()) {
        if (!getFolderRow(db, userId, fields.folderId.trim())) {
          await fs.promises.rm(uploaded.tempPath, { force: true });
          tempPath = null;
          return sendError(reply, 400, 'FOLDER_NOT_FOUND', '文件夹不存在');
        }
        folderId = fields.folderId.trim();
      }
      const sensitivityRaw = fields.sensitivity?.trim();
      if (sensitivityRaw && sensitivityRaw !== 'normal' && sensitivityRaw !== 'private') {
        await fs.promises.rm(uploaded.tempPath, { force: true });
        tempPath = null;
        return sendError(reply, 400, 'VALIDATION_ERROR', '隐私级别无效');
      }
      const sensitivity =
        (sensitivityRaw as 'normal' | 'private' | undefined) ?? defaultSensitivity;
      const description = fields.description ?? '';
      if (description.length > 2000) {
        await fs.promises.rm(uploaded.tempPath, { force: true });
        tempPath = null;
        return sendError(reply, 400, 'VALIDATION_ERROR', '描述过长');
      }
      const tagIds = (fields.tagIds ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (tagIds.length > 0 && !validateTagIds(db, userId, tagIds)) {
        await fs.promises.rm(uploaded.tempPath, { force: true });
        tempPath = null;
        return sendError(reply, 400, 'TAG_NOT_FOUND', '标签不存在');
      }

      const head = await readHead(uploaded.tempPath);
      const preview = detectPreview(uploaded.originalName, head);
      const mimeType = preview?.mime ?? 'application/octet-stream';

      finalPath = safeChildPath(config.filesDir, uploaded.storedName);
      await fs.promises.rename(uploaded.tempPath, finalPath);
      tempPath = null;

      let thumbName: string | null = null;
      if (
        thumbnailsEnabled &&
        preview?.kind === 'image' &&
        uploaded.sizeBytes <= MAX_THUMBNAIL_SOURCE_BYTES
      ) {
        try {
          thumbName = `${uploaded.storedName}.jpg`;
          thumbPath = safeChildPath(config.thumbsDir, thumbName);
          const input = await fs.promises.readFile(finalPath);
          const thumbBuffer = await new Transformer(input)
            .rotate()
            .resize({
              width: THUMBNAIL_MAX_EDGE,
              height: THUMBNAIL_MAX_EDGE,
              fit: ResizeFit.Inside,
            })
            .jpeg(80);
          await fs.promises.writeFile(thumbPath, thumbBuffer);
        } catch {
          if (thumbPath) await fs.promises.rm(thumbPath, { force: true }).catch(() => undefined);
          thumbPath = null;
          thumbName = null;
        }
      }

      const duplicates = db
        .prepare(
          `SELECT id FROM files
           WHERE user_id = ? AND sha256 = ? AND deleted_at IS NULL
           ORDER BY created_at ASC`,
        )
        .all(userId, uploaded.sha256) as Array<{ id: string }>;

      const id = `file_${crypto.randomUUID()}`;
      const now = nowIso();
      try {
        db.prepare(
          `INSERT INTO files
             (id, user_id, folder_id, original_name, stored_name, mime_type, size_bytes, sha256,
              thumb_path, description, is_favorite, sensitivity, deleted_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        ).run(
          id,
          userId,
          folderId,
          uploaded.originalName,
          uploaded.storedName,
          mimeType,
          uploaded.sizeBytes,
          uploaded.sha256,
          thumbName,
          description,
          parseBooleanField(fields.isFavorite) ? 1 : 0,
          sensitivity,
          now,
          now,
        );
        if (tagIds.length > 0) replaceFileTags(db, userId, id, tagIds);
      } catch (error) {
        if (finalPath) await fs.promises.rm(finalPath, { force: true }).catch(() => undefined);
        if (thumbPath) await fs.promises.rm(thumbPath, { force: true }).catch(() => undefined);
        throw error;
      }

      const detail = getFileDetail(db, userId, id);
      const duplicateDtos = duplicates
        .map((row) => getFileDetail(db, userId, row.id))
        .filter((item): item is NonNullable<typeof item> => item !== null);
      return reply.code(201).send({
        file: detail,
        duplicates: duplicateDtos,
        storage: { freeRatio: storage.freeRatio, warning: storage.decision === 'warn' },
      });
    } finally {
      activeUploads -= 1;
      if (tempPath) await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
    }
  });

  app.get('/api/files/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const detail = getFileDetail(db, userId, id);
    if (!detail) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    return reply.send(detail);
  });

  app.patch('/api/files/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getFileRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    const body = parseBody(UpdateFileBody, request.body, reply);
    if (!body) return;
    if (Object.keys(body).length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供一个要修改的字段');
    }
    if (body.folderId !== undefined && body.folderId !== null) {
      if (!getFolderRow(db, userId, body.folderId)) {
        return sendError(reply, 400, 'FOLDER_NOT_FOUND', '文件夹不存在');
      }
    }
    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.originalName !== undefined) {
      sets.push('original_name = ?');
      values.push(sanitizeOriginalName(body.originalName));
    }
    if (body.folderId !== undefined) {
      sets.push('folder_id = ?');
      values.push(body.folderId);
    }
    if (body.description !== undefined) {
      sets.push('description = ?');
      values.push(body.description);
    }
    if (body.isFavorite !== undefined) {
      sets.push('is_favorite = ?');
      values.push(body.isFavorite ? 1 : 0);
    }
    if (body.sensitivity !== undefined) {
      sets.push('sensitivity = ?');
      values.push(body.sensitivity);
    }
    sets.push('updated_at = ?');
    values.push(nowIso());
    db.prepare(`UPDATE files SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
      ...values,
      id,
      userId,
    );
    const detail = getFileDetail(db, userId, id);
    if (!detail) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    return reply.send(detail);
  });

  app.post('/api/files/:id/move', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getFileRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    const body = parseBody(MoveFileBody, request.body, reply);
    if (!body) return;
    if (body.folderId !== null && !getFolderRow(db, userId, body.folderId)) {
      return sendError(reply, 400, 'FOLDER_NOT_FOUND', '文件夹不存在');
    }
    db.prepare(
      'UPDATE files SET folder_id = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    ).run(body.folderId, nowIso(), id, userId);
    const detail = getFileDetail(db, userId, id);
    if (!detail) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    return reply.send(detail);
  });

  app.patch('/api/files/:id/tags', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getFileRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    const body = parseBody(UpdateFileTagsBody, request.body, reply);
    if (!body) return;
    if (!validateTagIds(db, userId, body.tagIds)) {
      return sendError(reply, 400, 'TAG_NOT_FOUND', '标签不存在');
    }
    const run = db.transaction(() => {
      replaceFileTags(db, userId, id, body.tagIds);
      db.prepare('UPDATE files SET updated_at = ? WHERE id = ? AND user_id = ?').run(
        nowIso(),
        id,
        userId,
      );
    });
    run();
    const detail = getFileDetail(db, userId, id);
    if (!detail) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    return reply.send(detail);
  });

  app.delete('/api/files/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getFileRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    const now = nowIso();
    db.prepare('UPDATE files SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
      now,
      now,
      id,
      userId,
    );
    return reply.code(204).send();
  });

  const resolveStoredFile = async (
    file: FileRow,
    reply: FastifyReply,
  ): Promise<{ filePath: string; stat: fs.Stats } | null> => {
    let filePath: string;
    try {
      filePath = safeChildPath(config.filesDir, file.stored_name);
    } catch {
      sendError(reply, 404, 'FILE_CONTENT_MISSING', '文件内容不存在');
      return null;
    }
    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) {
        sendError(reply, 404, 'FILE_CONTENT_MISSING', '文件内容不存在');
        return null;
      }
      return { filePath, stat };
    } catch {
      sendError(reply, 404, 'FILE_CONTENT_MISSING', '文件内容不存在');
      return null;
    }
  };

  app.get('/api/files/:id/download', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const file = getFileRow(db, userId, id);
    if (!file) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    const resolved = await resolveStoredFile(file, reply);
    if (!resolved) return;
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Length', String(resolved.stat.size));
    reply.header('Content-Disposition', contentDisposition('attachment', file.original_name));
    reply.header('Cache-Control', 'private, no-store');
    return reply.send(fs.createReadStream(resolved.filePath));
  });

  app.get('/api/files/:id/preview', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const file = getFileRow(db, userId, id);
    if (!file) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    const resolved = await resolveStoredFile(file, reply);
    if (!resolved) return;
    let head: Buffer;
    try {
      head = await readHead(resolved.filePath);
    } catch {
      return sendError(reply, 404, 'FILE_CONTENT_MISSING', '文件内容不存在');
    }
    const preview = detectPreview(file.original_name, head);
    if (!preview) {
      return sendError(reply, 415, 'PREVIEW_NOT_SUPPORTED', '该文件类型不支持在线预览，请下载查看');
    }
    const contentType = preview.kind === 'text' ? 'text/plain; charset=utf-8' : preview.mime;
    reply.header('Content-Type', contentType);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Length', String(resolved.stat.size));
    reply.header('Content-Disposition', contentDisposition('inline', file.original_name));
    reply.header('Cache-Control', 'private, no-store');
    return reply.send(fs.createReadStream(resolved.filePath));
  });

  app.get('/api/files/:id/thumbnail', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const file = getFileRow(db, userId, id);
    if (!file) return sendError(reply, 404, 'FILE_NOT_FOUND', '文件不存在');
    if (!file.thumb_path) return sendError(reply, 404, 'THUMBNAIL_NOT_FOUND', '该文件没有缩略图');
    let thumbPath: string;
    try {
      thumbPath = safeChildPath(config.thumbsDir, path.basename(file.thumb_path));
    } catch {
      return sendError(reply, 404, 'THUMBNAIL_NOT_FOUND', '该文件没有缩略图');
    }
    try {
      const stat = await fs.promises.stat(thumbPath);
      if (!stat.isFile()) throw new Error('not a file');
      reply.header('Content-Type', 'image/jpeg');
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Content-Length', String(stat.size));
      reply.header('Cache-Control', 'private, max-age=3600');
      return reply.send(fs.createReadStream(thumbPath));
    } catch {
      return sendError(reply, 404, 'THUMBNAIL_NOT_FOUND', '该文件没有缩略图');
    }
  });
}
