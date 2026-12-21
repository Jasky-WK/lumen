import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transformer } from '@napi-rs/image';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { diskSpaceDecision, sanitizeOriginalName } from '../src/files.js';

const TEST_SECRET = 'daydeck-files-test-secret-0123456789abcdef';
const PASSWORD = 'files-test-password';

type TestContext = {
  ctx: AppContext;
  config: AppConfig;
  cleanup: () => Promise<void>;
};

type ApiResponse = {
  statusCode: number;
  body: string;
  json: <T = unknown>() => T;
  headers: Record<string, unknown>;
};

type FileUploadInput = {
  filename: string;
  content: Buffer;
  contentType?: string;
};

type AuthedApp = TestContext & {
  api: (method: string, url: string, payload?: unknown) => Promise<ApiResponse>;
  upload: (
    file: FileUploadInput | null,
    fields?: Record<string, string>,
    options?: { csrf?: boolean },
  ) => Promise<ApiResponse>;
  csrfToken: string;
  cookie: string;
};

type FileDto = {
  id: string;
  folderId: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  hasThumbnail: boolean;
  thumbUrl: string | null;
  previewable: boolean;
  previewKind: 'image' | 'pdf' | 'text' | null;
  description: string;
  isFavorite: boolean;
  sensitivity: string;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  tags: Array<{ id: string; name: string; color: string }>;
};

type UploadResult = {
  file: FileDto;
  duplicates: FileDto[];
  storage: { freeRatio: number; warning: boolean };
};

type FolderDto = {
  id: string;
  parentId: string | null;
  name: string;
  sortOrder: number;
  fileCount: number;
  childCount: number;
  createdAt: string;
};

type FileListDto = {
  items: FileDto[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

function parseSetCookie(headers: Record<string, unknown>): Record<string, string> {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const out: Record<string, string> = {};
  for (const item of list) {
    const first = item.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    out[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
  }
  return out;
}

async function createTestApp(extraEnv: Record<string, string> = {}): Promise<TestContext> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-files-'));
  const saved = new Map<string, string | undefined>();
  const overrides: Record<string, string> = {
    NODE_ENV: 'test',
    DATA_DIR: dataDir,
    SESSION_SECRET: TEST_SECRET,
    LOG_LEVEL: 'silent',
    APP_URL: 'http://localhost:8916',
    TZ: 'Asia/Shanghai',
    ...extraEnv,
  };
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }
  const config = loadConfig();
  const ctx = await buildApp(config);
  return {
    ctx,
    config,
    cleanup: async () => {
      await ctx.app.close();
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
  };
}

function buildMultipart(
  file: FileUploadInput | null,
  fields: Record<string, string>,
): { body: Buffer; contentType: string } {
  const boundary = `----daydeck${crypto.randomBytes(8).toString('hex')}`;
  const chunks: Buffer[] = [];
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.contentType ?? 'application/octet-stream'}\r\n\r\n`,
        'utf8',
      ),
    );
    chunks.push(file.content);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function createAuthedApp(extraEnv: Record<string, string> = {}): Promise<AuthedApp> {
  const t = await createTestApp(extraEnv);
  const me = await t.ctx.app.inject({ method: 'GET', url: '/api/auth/me' });
  const meBody = me.json() as { csrfToken: string };
  const meCookies = parseSetCookie(me.headers as Record<string, unknown>);
  const csrfCookie = `daydeck_csrf=${meCookies.daydeck_csrf}`;
  const setup = await t.ctx.app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: { cookie: csrfCookie, 'x-csrf-token': meBody.csrfToken },
    payload: { password: PASSWORD, displayName: 'Owner' },
  });
  assert.equal(setup.statusCode, 201, setup.body);
  const setupCookies = parseSetCookie(setup.headers as Record<string, unknown>);
  const cookie = `${csrfCookie}; daydeck_session=${setupCookies.daydeck_session}`;
  const api = async (method: string, url: string, payload?: unknown): Promise<ApiResponse> =>
    t.ctx.app.inject({
      method: method as 'GET' | 'POST' | 'PATCH' | 'DELETE',
      url,
      headers: { cookie, 'x-csrf-token': meBody.csrfToken },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
  const upload = async (
    file: FileUploadInput | null,
    fields: Record<string, string> = {},
    options: { csrf?: boolean } = {},
  ): Promise<ApiResponse> => {
    const multipart = buildMultipart(file, fields);
    const headers: Record<string, string> = {
      cookie,
      'content-type': multipart.contentType,
    };
    if (options.csrf !== false) headers['x-csrf-token'] = meBody.csrfToken;
    return t.ctx.app.inject({
      method: 'POST',
      url: '/api/files',
      headers,
      payload: multipart.body,
    });
  };
  return { ...t, api, upload, csrfToken: meBody.csrfToken, cookie };
}

async function withApp(fn: (app: AuthedApp) => Promise<void>): Promise<void> {
  const app = await createAuthedApp();
  try {
    await fn(app);
  } finally {
    await app.cleanup();
  }
}

async function createFolder(app: AuthedApp, payload: Record<string, unknown>): Promise<FolderDto> {
  const res = await app.api('POST', '/api/folders', payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<FolderDto>();
}

async function uploadOk(
  app: AuthedApp,
  file: FileUploadInput,
  fields: Record<string, string> = {},
): Promise<UploadResult> {
  const res = await app.upload(file, fields);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<UploadResult>();
}

async function makeImage(format: 'png' | 'jpeg' | 'webp'): Promise<Buffer> {
  const pixels = Buffer.alloc(32 * 24 * 4);
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = 220;
    pixels[index + 1] = 80;
    pixels[index + 2] = 60;
    pixels[index + 3] = 255;
  }
  const transformer = Transformer.fromRgbaPixels(pixels, 32, 24);
  if (format === 'png') return transformer.png();
  if (format === 'jpeg') return transformer.jpeg(85);
  return transformer.webp(85);
}

test('文件夹树：创建、重命名移动、成环拦截、空文件夹删除与软删除', async () => {
  const anon = await createTestApp();
  try {
    for (const [method, url] of [
      ['GET', '/api/folders'],
      ['GET', '/api/files'],
      ['GET', '/api/files/file_x/download'],
      ['POST', '/api/folders'],
    ] as const) {
      const res = await anon.ctx.app.inject({ method, url });
      assert.equal(res.statusCode, 401, `${method} ${url}`);
    }
  } finally {
    await anon.cleanup();
  }

  await withApp(async (app) => {
    const empty = (await app.api('GET', '/api/folders')).json<{ items: FolderDto[] }>();
    assert.deepEqual(empty.items, []);

    const badName = await app.api('POST', '/api/folders', { name: '   ' });
    assert.equal(badName.statusCode, 400);

    const root = await createFolder(app, { name: '合同' });
    assert.equal(root.parentId, null);
    assert.equal(root.fileCount, 0);
    assert.equal(root.childCount, 0);
    const child = await createFolder(app, { name: '2026', parentId: root.id });
    assert.equal(child.parentId, root.id);

    const tree = (await app.api('GET', '/api/folders')).json<{ items: FolderDto[] }>();
    assert.equal(tree.items.length, 2);
    const rootInTree = tree.items.find((item) => item.id === root.id);
    assert.equal(rootInTree?.childCount, 1);

    const renamed = await app.api('PATCH', `/api/folders/${child.id}`, {
      name: '2026年',
      sortOrder: 5,
    });
    assert.equal(renamed.statusCode, 200, renamed.body);
    assert.equal(renamed.json<FolderDto>().name, '2026年');
    assert.equal(renamed.json<FolderDto>().sortOrder, 5);

    const emptyPatch = await app.api('PATCH', `/api/folders/${child.id}`, {});
    assert.equal(emptyPatch.statusCode, 400);
    const missingPatch = await app.api('PATCH', '/api/folders/folder_missing', { name: 'x' });
    assert.equal(missingPatch.statusCode, 404);
    const badParent = await app.api('PATCH', `/api/folders/${root.id}`, {
      parentId: 'folder_missing',
    });
    assert.equal(badParent.statusCode, 400);
    assert.equal(
      (badParent.json() as { error: { code: string } }).error.code,
      'FOLDER_NOT_FOUND',
    );
    const cycle = await app.api('PATCH', `/api/folders/${root.id}`, { parentId: child.id });
    assert.equal(cycle.statusCode, 400);
    assert.equal((cycle.json() as { error: { code: string } }).error.code, 'FOLDER_CYCLE');
    const self = await app.api('PATCH', `/api/folders/${root.id}`, { parentId: root.id });
    assert.equal(self.statusCode, 400);

    // 非空文件夹拒绝删除
    const nonEmpty = await app.api('DELETE', `/api/folders/${root.id}`);
    assert.equal(nonEmpty.statusCode, 409);
    assert.equal(
      (nonEmpty.json() as { error: { code: string } }).error.code,
      'FOLDER_NOT_EMPTY',
    );

    const deleteChild = await app.api('DELETE', `/api/folders/${child.id}`);
    assert.equal(deleteChild.statusCode, 204);
    const afterChild = (await app.api('GET', '/api/folders')).json<{ items: FolderDto[] }>();
    assert.deepEqual(
      afterChild.items.map((item) => item.id),
      [root.id],
    );
    assert.equal(afterChild.items[0]?.childCount, 0);

    const deleteRoot = await app.api('DELETE', `/api/folders/${root.id}`);
    assert.equal(deleteRoot.statusCode, 204);
    const afterRoot = (await app.api('GET', '/api/folders')).json<{ items: FolderDto[] }>();
    assert.equal(afterRoot.items.length, 0);
    assert.equal((await app.api('DELETE', `/api/folders/${root.id}`)).statusCode, 404);
    const deletedRow = app.ctx.db
      .prepare('SELECT deleted_at FROM folders WHERE id = ?')
      .get(root.id) as { deleted_at: string | null };
    assert.ok(deletedRow.deleted_at);
  });
});

test('文件上传、预览/下载/缩略图、MIME 伪装与路径穿越防护', async () => {
  await withApp(async (app) => {
    const { config } = app;
    const db = app.ctx.db;
    const folder = await createFolder(app, { name: '合同' });
    const tagRes = await app.api('POST', '/api/tags', { name: '文档', color: '#4C7DF0' });
    const tag = tagRes.json<{ id: string }>();

    // 文本文件 + 字段元数据 + 标签
    const textContent = Buffer.from('hello 世界\nline 2', 'utf8');
    const textResult = await uploadOk(
      app,
      { filename: 'notes.txt', content: textContent, contentType: 'text/plain' },
      {
        folderId: folder.id,
        description: '测试描述',
        tagIds: tag.id,
        isFavorite: '1',
        sensitivity: 'private',
      },
    );
    const textFile = textResult.file;
    assert.equal(textFile.originalName, 'notes.txt');
    assert.equal(textFile.folderId, folder.id);
    assert.equal(textFile.mimeType, 'text/plain');
    assert.equal(textFile.sizeBytes, textContent.length);
    assert.equal(textFile.sha256, crypto.createHash('sha256').update(textContent).digest('hex'));
    assert.equal(textFile.previewable, true);
    assert.equal(textFile.previewKind, 'text');
    assert.equal(textFile.hasThumbnail, false);
    assert.equal(textFile.thumbUrl, null);
    assert.equal(textFile.description, '测试描述');
    assert.equal(textFile.isFavorite, true);
    assert.equal(textFile.sensitivity, 'private');
    assert.deepEqual(textFile.tags.map((item) => item.name), ['文档']);
    assert.deepEqual(textResult.duplicates, []);
    assert.equal(textResult.storage.warning, false);

    const row = db
      .prepare('SELECT stored_name, thumb_path FROM files WHERE id = ?')
      .get(textFile.id) as { stored_name: string; thumb_path: string | null };
    assert.ok(!row.stored_name.includes('/'));
    assert.ok(!row.stored_name.includes('..'));
    assert.ok(fs.existsSync(path.join(config.filesDir, row.stored_name)));

    const previewText = await app.api('GET', `/api/files/${textFile.id}/preview`);
    assert.equal(previewText.statusCode, 200);
    assert.equal(previewText.headers['content-type'], 'text/plain; charset=utf-8');
    assert.equal(previewText.headers['x-content-type-options'], 'nosniff');
    assert.equal(previewText.body, textContent.toString('utf8'));
    assert.match(
      String(previewText.headers['content-disposition'] ?? ''),
      /^inline; filename="notes\.txt"/,
    );

    const downloadText = await app.api('GET', `/api/files/${textFile.id}/download`);
    assert.equal(downloadText.statusCode, 200);
    assert.equal(downloadText.headers['content-type'], 'application/octet-stream');
    assert.equal(downloadText.headers['x-content-type-options'], 'nosniff');
    assert.equal(downloadText.body, textContent.toString('utf8'));
    assert.match(
      String(downloadText.headers['content-disposition'] ?? ''),
      /^attachment; filename="notes\.txt"; filename\*=UTF-8''notes\.txt$/,
    );
    assert.equal(
      (await app.api('GET', `/api/files/${textFile.id}/thumbnail`)).statusCode,
      404,
    );

    // PNG 图片：缩略图生成
    const png = await makeImage('png');
    const pngResult = await uploadOk(
      app,
      { filename: '截图.png', content: png, contentType: 'image/png' },
      { folderId: folder.id, tagIds: ` ${tag.id} ` },
    );
    assert.equal(pngResult.file.mimeType, 'image/png');
    assert.equal(pngResult.file.previewKind, 'image');
    assert.equal(pngResult.file.hasThumbnail, true);
    assert.equal(pngResult.file.thumbUrl, `/api/files/${pngResult.file.id}/thumbnail`);
    const pngRow = db
      .prepare('SELECT thumb_path FROM files WHERE id = ?')
      .get(pngResult.file.id) as { thumb_path: string | null };
    assert.ok(pngRow.thumb_path);
    assert.ok(fs.existsSync(path.join(config.thumbsDir, pngRow.thumb_path)));
    const thumb = await app.ctx.app.inject({
      method: 'GET',
      url: `/api/files/${pngResult.file.id}/thumbnail`,
      headers: { cookie: app.cookie },
    });
    assert.equal(thumb.statusCode, 200);
    assert.equal(thumb.headers['content-type'], 'image/jpeg');
    assert.ok(thumb.rawPayload.length > 0);
    const previewImage = await app.api('GET', `/api/files/${pngResult.file.id}/preview`);
    assert.equal(previewImage.statusCode, 200);
    assert.equal(previewImage.headers['content-type'], 'image/png');
    assert.ok(previewImage.rawPayload.equals(png));

    // WebP
    const webp = await makeImage('webp');
    const webpResult = await uploadOk(app, {
      filename: 'pic.webp',
      content: webp,
      contentType: 'image/webp',
    });
    assert.equal(webpResult.file.mimeType, 'image/webp');
    assert.equal(webpResult.file.previewKind, 'image');

    // PDF：中文文件名下载头编码
    const pdfContent = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii');
    const pdfResult = await uploadOk(
      app,
      { filename: '合同.pdf', content: pdfContent, contentType: 'application/pdf' },
      { folderId: folder.id },
    );
    assert.equal(pdfResult.file.mimeType, 'application/pdf');
    assert.equal(pdfResult.file.previewKind, 'pdf');
    const previewPdf = await app.api('GET', `/api/files/${pdfResult.file.id}/preview`);
    assert.equal(previewPdf.statusCode, 200);
    assert.equal(previewPdf.headers['content-type'], 'application/pdf');
    assert.equal(previewPdf.body, pdfContent.toString('ascii'));
    const downloadPdf = await app.api('GET', `/api/files/${pdfResult.file.id}/download`);
    const pdfDisposition = String(downloadPdf.headers['content-disposition'] ?? '');
    assert.match(pdfDisposition, /^attachment; filename="__\.pdf"; filename\*=UTF-8''/);
    assert.ok(pdfDisposition.includes(encodeURIComponent('合同.pdf')));

    // Markdown
    const mdContent = Buffer.from('# 标题\n正文', 'utf8');
    const mdResult = await uploadOk(app, {
      filename: 'readme.md',
      content: mdContent,
      contentType: 'text/markdown',
    });
    assert.equal(mdResult.file.mimeType, 'text/markdown');
    assert.equal(mdResult.file.previewKind, 'text');
    const mdPreview = await app.api('GET', `/api/files/${mdResult.file.id}/preview`);
    assert.equal(mdPreview.headers['content-type'], 'text/plain; charset=utf-8');

    // 伪装为 PNG 的 HTML：不识别为图片，不放行内联预览
    const htmlPayload = '<html><script>alert(1)</script></html>';
    const spoofed = await uploadOk(app, {
      filename: 'fake.png',
      content: Buffer.from(htmlPayload, 'utf8'),
      contentType: 'image/png',
    });
    assert.equal(spoofed.file.mimeType, 'application/octet-stream');
    assert.equal(spoofed.file.previewable, false);
    assert.equal(spoofed.file.previewKind, null);
    const spoofedPreview = await app.api('GET', `/api/files/${spoofed.file.id}/preview`);
    assert.equal(spoofedPreview.statusCode, 415);
    assert.equal(
      (spoofedPreview.json() as { error: { code: string } }).error.code,
      'PREVIEW_NOT_SUPPORTED',
    );
    const spoofedDownload = await app.api('GET', `/api/files/${spoofed.file.id}/download`);
    assert.equal(spoofedDownload.headers['content-type'], 'application/octet-stream');
    assert.match(
      String(spoofedDownload.headers['content-disposition'] ?? ''),
      /^attachment; filename="fake\.png"/,
    );
    assert.equal(spoofedDownload.headers['x-content-type-options'], 'nosniff');

    // HTML / SVG 仅下载
    for (const item of [
      { filename: 'evil.html', content: '<script>alert(1)</script>', contentType: 'text/html' },
      {
        filename: 'evil.svg',
        content: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
        contentType: 'image/svg+xml',
      },
    ]) {
      const uploaded = await uploadOk(app, {
        filename: item.filename,
        content: Buffer.from(item.content, 'utf8'),
        contentType: item.contentType,
      });
      assert.equal(uploaded.file.mimeType, 'application/octet-stream');
      assert.equal(uploaded.file.previewable, false);
      const preview = await app.api('GET', `/api/files/${uploaded.file.id}/preview`);
      assert.equal(preview.statusCode, 415);
      const download = await app.api('GET', `/api/files/${uploaded.file.id}/download`);
      assert.equal(download.statusCode, 200);
      assert.equal(download.headers['content-type'], 'application/octet-stream');
      assert.equal(download.headers['x-content-type-options'], 'nosniff');
      assert.match(String(download.headers['content-disposition'] ?? ''), /^attachment;/);
    }

    // 路径穿越文件名：只保留基名，落盘随机名
    const traversal = await uploadOk(app, {
      filename: '../../etc/passwd',
      content: Buffer.from('x', 'utf8'),
      contentType: 'text/plain',
    });
    assert.equal(traversal.file.originalName, 'passwd');
    const traversalRow = db
      .prepare('SELECT stored_name FROM files WHERE id = ?')
      .get(traversal.file.id) as { stored_name: string };
    assert.ok(fs.existsSync(path.join(config.filesDir, traversalRow.stored_name)));
    assert.equal(fs.existsSync(path.join(config.dataDir, 'etc', 'passwd')), false);
    assert.equal(fs.existsSync(path.join(config.filesDir, '..', 'etc', 'passwd')), false);

    // 文件名清洗纯函数
    assert.equal(sanitizeOriginalName('evil\r\nX-Test: 1.txt'), 'evilX-Test: 1.txt');
    assert.equal(sanitizeOriginalName('..'), 'file');
    assert.equal(sanitizeOriginalName(''), 'file');
    assert.equal(sanitizeOriginalName('a\\b\\c.txt'), 'c.txt');
    assert.equal(sanitizeOriginalName('/etc/passwd'), 'passwd');

    // 非空文件夹（包含文件）删除被拒
    const folderDelete = await app.api('DELETE', `/api/folders/${folder.id}`);
    assert.equal(folderDelete.statusCode, 409);

    // 未登录访问文件内容被拒
    const anonPreview = await app.ctx.app.inject({
      method: 'GET',
      url: `/api/files/${textFile.id}/preview`,
    });
    assert.equal(anonPreview.statusCode, 401);
  });
});

test('文件元数据、标签、移动、搜索筛选、软删除与重复提示', async () => {
  await withApp(async (app) => {
    const { config } = app;
    const db = app.ctx.db;
    const folder = await createFolder(app, { name: '临时' });
    const tagRes = await app.api('POST', '/api/tags', { name: '文档' });
    const tag = tagRes.json<{ id: string }>();
    const tag2Res = await app.api('POST', '/api/tags', { name: '重要' });
    const tag2 = tag2Res.json<{ id: string }>();

    const alpha = await uploadOk(app, {
      filename: 'a.txt',
      content: Buffer.from('alpha', 'utf8'),
      contentType: 'text/plain',
    });
    const firstDup = await uploadOk(app, {
      filename: 'b.txt',
      content: Buffer.from('same-content', 'utf8'),
      contentType: 'text/plain',
    });
    assert.deepEqual(firstDup.duplicates, []);
    const secondDup = await uploadOk(app, {
      filename: 'c.txt',
      content: Buffer.from('same-content', 'utf8'),
      contentType: 'text/plain',
    });
    assert.equal(secondDup.duplicates.length, 1);
    assert.equal(secondDup.duplicates[0]?.id, firstDup.file.id);
    assert.equal(secondDup.file.sha256, firstDup.file.sha256);

    const detail = await uploadOk(app, {
      filename: 'd.txt',
      content: Buffer.from('delta', 'utf8'),
      contentType: 'text/plain',
    });
    const inFolder = await uploadOk(
      app,
      {
        filename: 'e.txt',
        content: Buffer.from('folder-file', 'utf8'),
        contentType: 'text/plain',
      },
      { folderId: folder.id },
    );
    assert.equal(inFolder.file.folderId, folder.id);

    // 元数据更新
    const patched = await app.api('PATCH', `/api/files/${detail.file.id}`, {
      originalName: '新名字.txt',
      description: '新描述',
      isFavorite: true,
      sensitivity: 'private',
      folderId: folder.id,
    });
    assert.equal(patched.statusCode, 200, patched.body);
    const patchedFile = patched.json<FileDto>();
    assert.equal(patchedFile.originalName, '新名字.txt');
    assert.equal(patchedFile.description, '新描述');
    assert.equal(patchedFile.isFavorite, true);
    assert.equal(patchedFile.sensitivity, 'private');
    assert.equal(patchedFile.folderId, folder.id);

    const badFolderPatch = await app.api('PATCH', `/api/files/${detail.file.id}`, {
      folderId: 'folder_missing',
    });
    assert.equal(badFolderPatch.statusCode, 400);
    const emptyPatch = await app.api('PATCH', `/api/files/${detail.file.id}`, {});
    assert.equal(emptyPatch.statusCode, 400);
    const missingPatch = await app.api('PATCH', '/api/files/file_missing', { description: 'x' });
    assert.equal(missingPatch.statusCode, 404);

    // 标签更新
    const tagged = await app.api('PATCH', `/api/files/${detail.file.id}/tags`, {
      tagIds: [tag2.id],
    });
    assert.equal(tagged.statusCode, 200, tagged.body);
    assert.deepEqual(tagged.json<FileDto>().tags.map((item) => item.id), [tag2.id]);
    const badTag = await app.api('PATCH', `/api/files/${detail.file.id}/tags`, {
      tagIds: ['tag_missing'],
    });
    assert.equal(badTag.statusCode, 400);
    assert.equal((badTag.json() as { error: { code: string } }).error.code, 'TAG_NOT_FOUND');

    // 文件夹非空（含两个文件）删除被拒
    assert.equal((await app.api('DELETE', `/api/folders/${folder.id}`)).statusCode, 409);

    // 移动文件到根目录
    const moved = await app.api('POST', `/api/files/${detail.file.id}/move`, { folderId: null });
    assert.equal(moved.statusCode, 200, moved.body);
    assert.equal(moved.json<FileDto>().folderId, null);
    const badMove = await app.api('POST', `/api/files/${detail.file.id}/move`, {
      folderId: 'folder_missing',
    });
    assert.equal(badMove.statusCode, 400);

    // 软删除文件夹中的文件后，文件夹变空可删除
    assert.equal((await app.api('DELETE', `/api/files/${inFolder.file.id}`)).statusCode, 204);
    assert.equal((await app.api('DELETE', `/api/folders/${folder.id}`)).statusCode, 204);

    // 软删除：不再出现在详情/列表/下载，但物理文件仍在磁盘等待回收站清理
    const dupRow = db
      .prepare('SELECT stored_name FROM files WHERE id = ?')
      .get(secondDup.file.id) as { stored_name: string };
    const dupPath = path.join(config.filesDir, dupRow.stored_name);
    assert.ok(fs.existsSync(dupPath));
    const deleteDup = await app.api('DELETE', `/api/files/${secondDup.file.id}`);
    assert.equal(deleteDup.statusCode, 204);
    assert.equal((await app.api('GET', `/api/files/${secondDup.file.id}`)).statusCode, 404);
    assert.equal(
      (await app.api('GET', `/api/files/${secondDup.file.id}/download`)).statusCode,
      404,
    );
    assert.ok(fs.existsSync(dupPath));
    const deletedRow = db
      .prepare('SELECT deleted_at FROM files WHERE id = ?')
      .get(secondDup.file.id) as { deleted_at: string | null };
    assert.ok(deletedRow.deleted_at);
    assert.equal((await app.api('DELETE', `/api/files/${secondDup.file.id}`)).statusCode, 404);

    // 筛选与分页：剩余 a.txt、b.txt、新名字.txt
    const all = (await app.api('GET', '/api/files')).json<FileListDto>();
    assert.equal(all.total, 3);
    assert.deepEqual(
      [...all.items.map((item) => item.id)].sort(),
      [alpha.file.id, firstDup.file.id, detail.file.id].sort(),
    );

    const rootOnly = (await app.api('GET', '/api/files?folderId=root')).json<FileListDto>();
    assert.equal(rootOnly.total, 3);

    const byTag = (
      await app.api('GET', `/api/files?tagId=${tag2.id}`)
    ).json<FileListDto>();
    assert.equal(byTag.total, 1);
    assert.equal(byTag.items[0]?.id, detail.file.id);

    const search = (await app.api('GET', '/api/files?search=新名字')).json<FileListDto>();
    assert.equal(search.total, 1);
    assert.equal(search.items[0]?.id, detail.file.id);
    const searchDesc = (
      await app.api('GET', '/api/files?search=新描述')
    ).json<FileListDto>();
    assert.equal(searchDesc.total, 1);

    const favorites = (await app.api('GET', '/api/files?favorite=1')).json<FileListDto>();
    assert.equal(favorites.total, 1);
    assert.equal(favorites.items[0]?.id, detail.file.id);

    const privateOnly = (
      await app.api('GET', '/api/files?sensitivity=private')
    ).json<FileListDto>();
    assert.equal(privateOnly.total, 1);

    const page1 = (await app.api('GET', '/api/files?page=1&pageSize=2')).json<FileListDto>();
    assert.equal(page1.items.length, 2);
    assert.equal(page1.total, 3);
    assert.equal(page1.hasMore, true);
    const page2 = (await app.api('GET', '/api/files?page=2&pageSize=2')).json<FileListDto>();
    assert.equal(page2.items.length, 1);
    assert.equal(page2.hasMore, false);

    const badFolderList = await app.api('GET', '/api/files?folderId=folder_missing');
    assert.equal(badFolderList.statusCode, 404);
    const badTagList = await app.api('GET', '/api/files?tagId=tag_missing');
    assert.equal(badTagList.statusCode, 404);

    // 清空标签
    const cleared = await app.api('PATCH', `/api/files/${detail.file.id}/tags`, { tagIds: [] });
    assert.equal(cleared.statusCode, 200);
    assert.equal(cleared.json<FileDto>().tags.length, 0);

    // 清空文件夹中的另一个文件后删除文件夹（校验 fileCount）
    const folderList = (await app.api('GET', '/api/folders')).json<{ items: FolderDto[] }>();
    assert.ok(folderList.items.every((item) => item.id !== folder.id));
  });
});

test('上传大小限制、磁盘水位策略与上传字段校验', async () => {
  assert.equal(diskSpaceDecision(0.04), 'reject');
  assert.equal(diskSpaceDecision(0.0499), 'reject');
  assert.equal(diskSpaceDecision(0.05), 'warn');
  assert.equal(diskSpaceDecision(0.149), 'warn');
  assert.equal(diskSpaceDecision(0.15), 'ok');
  assert.equal(diskSpaceDecision(1), 'ok');

  await withApp(async (app) => {
    const jsonUpload = await app.api('POST', '/api/files', { hello: 'world' });
    assert.equal(jsonUpload.statusCode, 400);
    assert.equal(
      (jsonUpload.json() as { error: { code: string } }).error.code,
      'INVALID_CONTENT_TYPE',
    );

    const noFile = await app.upload(null, { description: '无文件' });
    assert.equal(noFile.statusCode, 400);
    assert.equal((noFile.json() as { error: { code: string } }).error.code, 'FILE_REQUIRED');

    const noCsrf = await app.upload(
      { filename: 'a.txt', content: Buffer.from('a'), contentType: 'text/plain' },
      {},
      { csrf: false },
    );
    assert.equal(noCsrf.statusCode, 403);

    const fileInput: FileUploadInput = {
      filename: 'f.txt',
      content: Buffer.from('content', 'utf8'),
      contentType: 'text/plain',
    };
    const badFolder = await app.upload(fileInput, { folderId: 'folder_missing' });
    assert.equal(badFolder.statusCode, 400);
    assert.equal((badFolder.json() as { error: { code: string } }).error.code, 'FOLDER_NOT_FOUND');

    const badTag = await app.upload(fileInput, { tagIds: 'tag_missing' });
    assert.equal(badTag.statusCode, 400);
    assert.equal((badTag.json() as { error: { code: string } }).error.code, 'TAG_NOT_FOUND');

    const badSensitivity = await app.upload(fileInput, { sensitivity: 'secret' });
    assert.equal(badSensitivity.statusCode, 400);
    assert.equal(
      (badSensitivity.json() as { error: { code: string } }).error.code,
      'VALIDATION_ERROR',
    );

    const afterInvalid = (await app.api('GET', '/api/files')).json<FileListDto>();
    assert.equal(afterInvalid.total, 0);
    // 失败的校验不留下临时文件
    const leftover = fs.readdirSync(app.config.filesDir).filter((name) => name.startsWith('.tmp-'));
    assert.deepEqual(leftover, []);
  });

  // 通过缩小的上限验证 >200MB（默认值）拒绝逻辑
  const limited = await createAuthedApp({ MAX_UPLOAD_BYTES: '1024' });
  try {
    const tooBig = await limited.upload({
      filename: 'big.txt',
      content: Buffer.alloc(2048, 'a'),
      contentType: 'text/plain',
    });
    assert.equal(tooBig.statusCode, 413, tooBig.body);
    assert.equal((tooBig.json() as { error: { code: string } }).error.code, 'FILE_TOO_LARGE');
    const afterTooBig = (await limited.api('GET', '/api/files')).json<FileListDto>();
    assert.equal(afterTooBig.total, 0);
    const filesAfterTooBig = fs.readdirSync(limited.config.filesDir);
    assert.ok(filesAfterTooBig.every((name) => !name.startsWith('.tmp-')));

    const small = await limited.upload({
      filename: 'small.txt',
      content: Buffer.from('ok', 'utf8'),
      contentType: 'text/plain',
    });
    assert.equal(small.statusCode, 201, small.body);
    assert.equal(small.json<UploadResult>().file.sizeBytes, 2);
  } finally {
    await limited.cleanup();
  }
});
