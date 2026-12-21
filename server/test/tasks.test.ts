import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { nextOccurrence } from '../src/recurrence.js';

const TEST_SECRET = 'daydeck-tasks-test-secret-0123456789abcdef';
const PASSWORD = 'tasks-test-password';

type TestContext = {
  ctx: AppContext;
  cleanup: () => Promise<void>;
};

type ApiResponse = {
  statusCode: number;
  body: string;
  json: <T = unknown>() => T;
  headers: Record<string, unknown>;
};

type AuthedApp = TestContext & {
  api: (
    method: string,
    url: string,
    payload?: unknown,
  ) => Promise<{
    statusCode: number;
    body: string;
    json: <T = unknown>() => T;
    headers: Record<string, unknown>;
  }>;
  csrfToken: string;
  cookie: string;
};

type TaskDto = {
  id: string;
  seriesId: string | null;
  occurrenceKey: string | null;
  listId: string | null;
  title: string;
  notes: string;
  status: string;
  priority: string;
  dueDate: string | null;
  dueTime: string | null;
  recurrenceRule: string | null;
  parentId: string | null;
  sortOrder: number;
  sensitivity: string;
  completedAt: string | null;
  tags: Array<{ id: string; name: string; color: string }>;
  subtaskCount: number;
  completedSubtaskCount: number;
  children?: TaskDto[];
};

type TaskListDto = {
  items: TaskDto[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

type CompleteResultDto = {
  task: TaskDto;
  generatedTask: TaskDto | null;
  completion: { id: string; undoExpiresAt: string };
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

async function createTestApp(): Promise<TestContext> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-tasks-'));
  const saved = new Map<string, string | undefined>();
  const overrides: Record<string, string> = {
    NODE_ENV: 'test',
    DATA_DIR: dataDir,
    SESSION_SECRET: TEST_SECRET,
    LOG_LEVEL: 'silent',
    APP_URL: 'http://localhost:8916',
    TZ: 'Asia/Shanghai',
  };
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }
  const config = loadConfig();
  const ctx = await buildApp(config);
  return {
    ctx,
    cleanup: async () => {
      await ctx.app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
  };
}

async function createAuthedApp(): Promise<AuthedApp> {
  const t = await createTestApp();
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
  const sessionCookie = `daydeck_session=${setupCookies.daydeck_session}`;
  const cookie = `${csrfCookie}; ${sessionCookie}`;
  const api = async (method: string, url: string, payload?: unknown): Promise<ApiResponse> =>
    t.ctx.app.inject({
      method: method as 'GET' | 'POST' | 'PATCH' | 'DELETE',
      url,
      headers: { cookie, 'x-csrf-token': meBody.csrfToken },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
  return { ...t, api, csrfToken: meBody.csrfToken, cookie };
}

async function withApp(fn: (app: AuthedApp) => Promise<void>): Promise<void> {
  const app = await createAuthedApp();
  try {
    await fn(app);
  } finally {
    await app.cleanup();
  }
}

async function createTask(app: AuthedApp, payload: Record<string, unknown>): Promise<TaskDto> {
  const res = await app.api('POST', '/api/tasks', payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<TaskDto>();
}

async function completeTask(app: AuthedApp, id: string): Promise<CompleteResultDto> {
  const res = await app.api('POST', `/api/tasks/${id}/complete`);
  assert.equal(res.statusCode, 200, res.body);
  return res.json<CompleteResultDto>();
}

test('任务接口要求认证并校验输入', async () => {
  const anon = await createTestApp();
  try {
    for (const [method, url] of [
      ['GET', '/api/tasks'],
      ['GET', '/api/today'],
      ['POST', '/api/tasks'],
      ['GET', '/api/lists'],
      ['GET', '/api/tags'],
    ] as const) {
      const res = await anon.ctx.app.inject({ method, url });
      assert.equal(res.statusCode, 401, `${method} ${url}`);
      assert.equal((res.json() as { error: { code: string } }).error.code, 'UNAUTHENTICATED');
    }
  } finally {
    await anon.cleanup();
  }

  await withApp(async (app) => {
    const emptyTitle = await app.api('POST', '/api/tasks', { title: '   ' });
    assert.equal(emptyTitle.statusCode, 400);

    const badDate = await app.api('POST', '/api/tasks', {
      title: '无效日期',
      dueDate: '2026-02-30',
    });
    assert.equal(badDate.statusCode, 400);
    assert.equal((badDate.json() as { error: { code: string } }).error.code, 'VALIDATION_ERROR');

    const badTime = await app.api('POST', '/api/tasks', {
      title: '无效时间',
      dueTime: '25:00',
    });
    assert.equal(badTime.statusCode, 400);

    const badFreq = await app.api('POST', '/api/tasks', {
      title: '无效重复',
      recurrenceRule: 'FREQ=HOURLY',
    });
    assert.equal(badFreq.statusCode, 400);
    assert.match(badFreq.body, /不支持的重复频率/);

    const badByday = await app.api('POST', '/api/tasks', {
      title: '无效 BYDAY',
      recurrenceRule: 'FREQ=DAILY;BYDAY=MO',
    });
    assert.equal(badByday.statusCode, 400);

    const badList = await app.api('POST', '/api/tasks', {
      title: '无效清单',
      listId: 'list_missing',
    });
    assert.equal(badList.statusCode, 400);
    assert.equal((badList.json() as { error: { code: string } }).error.code, 'LIST_NOT_FOUND');

    const badTag = await app.api('POST', '/api/tasks', {
      title: '无效标签',
      tagIds: ['tag_missing'],
    });
    assert.equal(badTag.statusCode, 400);
    assert.equal((badTag.json() as { error: { code: string } }).error.code, 'TAG_NOT_FOUND');

    const badParent = await app.api('POST', '/api/tasks', {
      title: '无效父任务',
      parentId: 'task_missing',
    });
    assert.equal(badParent.statusCode, 400);
    assert.equal((badParent.json() as { error: { code: string } }).error.code, 'PARENT_NOT_FOUND');

    const missing = await app.api('PATCH', '/api/tasks/task_missing', { title: 'x' });
    assert.equal(missing.statusCode, 404);

    const noFields = await app.api('PATCH', '/api/tasks/task_missing', {});
    assert.equal(noFields.statusCode, 404);

    const emptyPatch = await createTask(app, { title: '待更新' });
    const emptyPatchRes = await app.api('PATCH', `/api/tasks/${emptyPatch.id}`, {});
    assert.equal(emptyPatchRes.statusCode, 400);

    const badColor = await app.api('POST', '/api/lists', { name: '颜色错误', color: 'red' });
    assert.equal(badColor.statusCode, 400);

    const badToday = await app.api('GET', '/api/today?date=2026-13-01');
    assert.equal(badToday.statusCode, 400);
  });
});

test('任务 CRUD、无限层级子任务、筛选排序与软删除', async () => {
  await withApp(async (app) => {
    const tagRes = await app.api('POST', '/api/tags', { name: '重要', color: '#FF6B6B' });
    assert.equal(tagRes.statusCode, 201, tagRes.body);
    const tag = tagRes.json<{ id: string }>();

    const root = await createTask(app, {
      title: '季度规划',
      priority: 'high',
      dueDate: '2026-03-20',
      dueTime: '09:30',
      listId: 'list_work',
      tagIds: [tag.id],
      subtasks: ['调研', '写方案'],
    });
    assert.equal(root.listId, 'list_work');
    assert.equal(root.tags.length, 1);
    assert.equal(root.tags[0]?.name, '重要');
    assert.equal(root.subtaskCount, 2);
    assert.equal(root.completedSubtaskCount, 0);
    assert.equal(root.children?.length, 2);
    const [first, second] = root.children ?? [];
    assert.ok(first && second);
    assert.equal(first.parentId, root.id);
    assert.equal(first.listId, 'list_work');

    // 第三层子任务（孙任务），清单继承父任务
    const grandchild = await createTask(app, {
      title: '收集数据',
      parentId: first.id,
    });
    assert.equal(grandchild.parentId, first.id);
    assert.equal(grandchild.listId, 'list_work');
    assert.equal(grandchild.recurrenceRule, null);

    const detail = (
      await app.api('GET', `/api/tasks/${root.id}`)
    ).json<TaskDto>();
    assert.equal(detail.children?.[0]?.children?.[0]?.title, '收集数据');
    assert.equal(detail.subtaskCount, 2);

    // 更新状态与标题
    const patched = await app.api('PATCH', `/api/tasks/${first.id}`, {
      title: '调研（更新）',
      status: 'doing',
    });
    assert.equal(patched.statusCode, 200);
    assert.equal(patched.json<TaskDto>().status, 'doing');
    assert.equal(patched.json<TaskDto>().title, '调研（更新）');

    // 筛选
    const rootChildren = (
      await app.api('GET', `/api/tasks?parentId=${root.id}`)
    ).json<TaskListDto>();
    assert.equal(rootChildren.total, 2);
    assert.deepEqual(
      rootChildren.items.map((item) => item.title),
      ['调研（更新）', '写方案'],
    );

    const doing = (await app.api('GET', '/api/tasks?status=doing')).json<TaskListDto>();
    assert.equal(doing.total, 1);
    assert.equal(doing.items[0]?.id, first.id);

    const byList = (await app.api('GET', '/api/tasks?listId=list_work')).json<TaskListDto>();
    assert.equal(byList.total, 4);

    const search = (await app.api('GET', '/api/tasks?search=季度')).json<TaskListDto>();
    assert.equal(search.total, 1);
    assert.equal(search.items[0]?.id, root.id);

    const byTag = (await app.api('GET', `/api/tasks?tagId=${tag.id}`)).json<TaskListDto>();
    assert.equal(byTag.total, 1);

    const byDue = (
      await app.api('GET', '/api/tasks?dueFrom=2026-03-20&dueTo=2026-03-20')
    ).json<TaskListDto>();
    assert.equal(byDue.total, 1);

    const rootOnly = (await app.api('GET', '/api/tasks?parentId=root')).json<TaskListDto>();
    assert.equal(rootOnly.total, 1);

    const badStatus = await app.api('GET', '/api/tasks?status=unknown');
    assert.equal(badStatus.statusCode, 400);

    // 「顺延」只修改 dueDate
    const snoozed = await app.api('PATCH', `/api/tasks/${root.id}`, {
      dueDate: '2026-03-21',
    });
    assert.equal(snoozed.statusCode, 200);
    const snoozedTask = snoozed.json<TaskDto>();
    assert.equal(snoozedTask.dueDate, '2026-03-21');
    assert.equal(snoozedTask.title, '季度规划');
    assert.equal(snoozedTask.priority, 'high');

    // 防止父任务成环
    const cycle = await app.api('PATCH', `/api/tasks/${root.id}`, { parentId: first.id });
    assert.equal(cycle.statusCode, 400);
    assert.equal((cycle.json() as { error: { code: string } }).error.code, 'PARENT_CYCLE');
    const selfParent = await app.api('PATCH', `/api/tasks/${root.id}`, { parentId: root.id });
    assert.equal(selfParent.statusCode, 400);

    // 清空/设置标签
    const cleared = await app.api('PATCH', `/api/tasks/${root.id}`, { tagIds: [] });
    assert.equal(cleared.statusCode, 200);
    assert.equal(cleared.json<TaskDto>().tags.length, 0);

    // 排序
    await app.api('POST', `/api/tasks/${first.id}/reorder`, {
      sortOrder: 1,
      parentId: root.id,
    });
    const reordered = await app.api('POST', `/api/tasks/${second.id}/reorder`, {
      sortOrder: 0,
      parentId: root.id,
    });
    assert.equal(reordered.statusCode, 200);
    assert.equal(reordered.json<TaskDto>().sortOrder, 0);
    const sorted = (
      await app.api('GET', `/api/tasks?parentId=${root.id}`)
    ).json<TaskListDto>();
    assert.equal(sorted.items[0]?.id, second.id);
    assert.equal(sorted.items[1]?.id, first.id);

    // 软删除子任务
    const delChild = await app.api('DELETE', `/api/tasks/${first.id}`);
    assert.equal(delChild.statusCode, 204);
    assert.equal((await app.api('GET', `/api/tasks/${first.id}`)).statusCode, 404);
    const afterChildDelete = (
      await app.api('GET', `/api/tasks/${root.id}`)
    ).json<TaskDto>();
    assert.equal(afterChildDelete.children?.length, 1);
    assert.equal(afterChildDelete.subtaskCount, 1);
    const deletedRow = app.ctx.db
      .prepare('SELECT deleted_at FROM tasks WHERE id = ?')
      .get(first.id) as { deleted_at: string | null };
    assert.ok(deletedRow.deleted_at);

    // 软删除父任务会级联软删除后代
    const delRoot = await app.api('DELETE', `/api/tasks/${root.id}`);
    assert.equal(delRoot.statusCode, 204);
    const all = (await app.api('GET', '/api/tasks?status=all')).json<TaskListDto>();
    assert.equal(all.total, 0);
    const childRow = app.ctx.db
      .prepare('SELECT deleted_at FROM tasks WHERE id = ?')
      .get(second.id) as { deleted_at: string | null };
    assert.ok(childRow.deleted_at);
  });
});

test('清单删除将任务移入收件箱，标签删除仅解除关联', async () => {
  await withApp(async (app) => {
    const initialLists = (
      await app.api('GET', '/api/lists')
    ).json<{ items: Array<{ id: string; name: string }> }>();
    assert.deepEqual(
      initialLists.items.map((item) => item.name),
      ['收件箱', '工作', '个人'],
    );

    const createdList = await app.api('POST', '/api/lists', {
      name: '学习',
      color: '#123456',
    });
    assert.equal(createdList.statusCode, 201);
    const list = createdList.json<{ id: string; name: string; sortOrder: number }>();
    assert.equal(list.sortOrder, 3);

    const patchedList = await app.api('PATCH', `/api/lists/${list.id}`, {
      name: '学习计划',
      color: '#ABCDEF',
      sortOrder: 5,
    });
    assert.equal(patchedList.statusCode, 200);
    assert.equal(patchedList.json<{ name: string }>().name, '学习计划');

    const task = await createTask(app, { title: '读书', listId: list.id });
    assert.equal(task.listId, list.id);

    const listsWithCount = (
      await app.api('GET', '/api/lists')
    ).json<{ items: Array<{ id: string; taskCount: number }> }>();
    assert.equal(listsWithCount.items.find((item) => item.id === list.id)?.taskCount, 1);

    const deleteList = await app.api('DELETE', `/api/lists/${list.id}`);
    assert.equal(deleteList.statusCode, 204);
    const moved = (await app.api('GET', `/api/tasks/${task.id}`)).json<TaskDto>();
    assert.equal(moved.listId, 'list_inbox');

    const deleteInbox = await app.api('DELETE', '/api/lists/list_inbox');
    assert.equal(deleteInbox.statusCode, 400);
    assert.equal(
      (deleteInbox.json() as { error: { code: string } }).error.code,
      'CANNOT_DELETE_INBOX',
    );

    // 标签
    const tagRes = await app.api('POST', '/api/tags', { name: '重要', color: '#FF0000' });
    assert.equal(tagRes.statusCode, 201);
    const tag = tagRes.json<{ id: string }>();
    const tagged = await createTask(app, { title: '带标签任务', tagIds: [tag.id] });
    assert.equal(tagged.tags.length, 1);

    const tags = (
      await app.api('GET', '/api/tags')
    ).json<{ items: Array<{ id: string; name: string; taskCount: number }> }>();
    assert.equal(tags.items.find((item) => item.id === tag.id)?.taskCount, 1);

    const renamed = await app.api('PATCH', `/api/tags/${tag.id}`, { name: '紧急' });
    assert.equal(renamed.statusCode, 200);
    assert.equal(
      (await app.api('GET', `/api/tasks/${tagged.id}`)).json<TaskDto>().tags[0]?.name,
      '紧急',
    );

    const deleteTag = await app.api('DELETE', `/api/tags/${tag.id}`);
    assert.equal(deleteTag.statusCode, 204);
    const afterTagDelete = (
      await app.api('GET', `/api/tasks/${tagged.id}`)
    ).json<TaskDto>();
    assert.equal(afterTagDelete.title, '带标签任务');
    assert.equal(afterTagDelete.tags.length, 0);
    const remainingTasks = (await app.api('GET', '/api/tasks')).json<TaskListDto>();
    assert.equal(remainingTasks.total, 2);
    const tagLinks = app.ctx.db
      .prepare('SELECT COUNT(*) AS count FROM task_tags WHERE tag_id = ?')
      .get(tag.id) as { count: number };
    assert.equal(tagLinks.count, 0);
  });
});

test('完成任务归档未完成后代，8 秒内撤销可恢复原状态', async () => {
  await withApp(async (app) => {
    const root = await createTask(app, {
      title: '发布版本',
      subtasks: ['准备材料', '通知团队'],
    });
    const [childA, childB] = root.children ?? [];
    assert.ok(childA && childB);
    const grandchild = await createTask(app, { title: '子步骤', parentId: childA.id });

    const completedB = await completeTask(app, childB.id);
    assert.equal(completedB.task.status, 'done');
    assert.ok(completedB.task.completedAt);
    assert.equal(completedB.generatedTask, null);
    const completionRow = app.ctx.db
      .prepare('SELECT * FROM task_completions WHERE id = ?')
      .get(completedB.completion.id) as {
      previous_state_json: string;
      undo_expires_at: string;
      generated_task_id: string | null;
    };
    assert.ok(completionRow);
    assert.equal(completionRow.generated_task_id, null);
    const undoDeadline = Date.parse(completedB.completion.undoExpiresAt);
    const completedAt = Date.parse(completedB.task.completedAt ?? '');
    assert.equal(undoDeadline - completedAt, 8000);

    const rootComplete = await completeTask(app, root.id);
    assert.equal(rootComplete.task.status, 'done');
    assert.equal(rootComplete.task.completedSubtaskCount, 1);

    const getStatus = (id: string): string =>
      (
        app.ctx.db.prepare('SELECT status FROM tasks WHERE id = ?').get(id) as {
          status: string;
        }
      ).status;
    assert.equal(getStatus(childA.id), 'archived');
    assert.equal(getStatus(grandchild.id), 'archived');
    assert.equal(getStatus(childB.id), 'done');

    // 已完成任务不能重复完成
    const again = await app.api('POST', `/api/tasks/${childB.id}/complete`);
    assert.equal(again.statusCode, 409);
    assert.equal(
      (again.json() as { error: { code: string } }).error.code,
      'TASK_ALREADY_DONE',
    );

    // 8 秒内撤销
    const undo = await app.api('POST', `/api/tasks/${root.id}/undo-complete`);
    assert.equal(undo.statusCode, 200, undo.body);
    const restored = undo.json<{ task: TaskDto }>().task;
    assert.equal(restored.status, 'todo');
    assert.equal(restored.completedAt, null);
    assert.equal(getStatus(childA.id), 'todo');
    assert.equal(getStatus(grandchild.id), 'todo');
    assert.equal(getStatus(childB.id), 'done');
    assert.equal(restored.completedSubtaskCount, 1);
    const remaining = app.ctx.db
      .prepare('SELECT COUNT(*) AS count FROM task_completions WHERE task_id = ?')
      .get(root.id) as { count: number };
    assert.equal(remaining.count, 0);

    const undoAgain = await app.api('POST', `/api/tasks/${root.id}/undo-complete`);
    assert.equal(undoAgain.statusCode, 404);
    assert.equal(
      (undoAgain.json() as { error: { code: string } }).error.code,
      'NO_COMPLETION',
    );
  });
});

test('重复任务：月末夹取、闰年、周规则与下一实例生成', async () => {
  // 纯函数表驱动补充
  assert.equal(nextOccurrence('FREQ=MONTHLY', '2026-01-31', '2026-01-31'), '2026-02-28');
  assert.equal(nextOccurrence('FREQ=MONTHLY', '2028-01-31', '2028-01-31'), '2028-02-29');
  assert.equal(nextOccurrence('FREQ=YEARLY', '2028-02-29', '2028-02-29'), '2029-02-28');
  assert.equal(
    nextOccurrence('FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE,FR', '2026-03-16', '2026-03-16'),
    '2026-03-18',
  );
  assert.equal(
    nextOccurrence('FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE,FR', '2026-03-20', '2026-03-20'),
    '2026-03-23',
  );
  assert.equal(nextOccurrence('FREQ=DAILY;INTERVAL=2', '2026-03-01', '2026-03-01'), '2026-03-03');
  assert.equal(nextOccurrence('FREQ=WEEKLY;INTERVAL=2', '2026-03-16', '2026-03-16'), '2026-03-30');

  await withApp(async (app) => {
    const tagRes = await app.api('POST', '/api/tags', { name: '账单' });
    const tag = tagRes.json<{ id: string }>();

    const monthly = await createTask(app, {
      title: '月付房租',
      dueDate: '2026-01-31',
      dueTime: '10:00',
      recurrenceRule: 'FREQ=MONTHLY',
      tagIds: [tag.id],
    });
    const first = await completeTask(app, monthly.id);
    assert.ok(first.generatedTask);
    assert.equal(first.generatedTask.dueDate, '2026-02-28');
    assert.equal(first.generatedTask.occurrenceKey, '2026-02-28');
    assert.equal(first.generatedTask.dueTime, '10:00');
    assert.equal(first.generatedTask.status, 'todo');
    assert.equal(first.generatedTask.recurrenceRule, 'FREQ=MONTHLY');
    assert.equal(first.generatedTask.tags[0]?.name, '账单');
    assert.ok(first.generatedTask.seriesId);
    assert.equal(first.task.seriesId, first.generatedTask.seriesId);
    const firstSeriesId = first.generatedTask.seriesId;

    // 2/28 再次完成：仍按系列首实例 31 日夹取到 3/31，不永久漂移
    const second = await completeTask(app, first.generatedTask.id);
    assert.ok(second.generatedTask);
    assert.equal(second.generatedTask.dueDate, '2026-03-31');
    assert.equal(second.generatedTask.occurrenceKey, '2026-03-31');
    assert.equal(second.generatedTask.seriesId, firstSeriesId);

    const leap = await createTask(app, {
      title: '闰年账单',
      dueDate: '2028-01-31',
      recurrenceRule: 'FREQ=MONTHLY',
    });
    const leapDone = await completeTask(app, leap.id);
    assert.equal(leapDone.generatedTask?.dueDate, '2028-02-29');

    const weekly = await createTask(app, {
      title: '周会',
      dueDate: '2026-03-16',
      recurrenceRule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE,FR',
    });
    const weeklyDone = await completeTask(app, weekly.id);
    assert.equal(weeklyDone.generatedTask?.dueDate, '2026-03-18');

    const unknownConflict = await app.api('POST', '/api/tasks/task_missing/undo-complete');
    assert.equal(unknownConflict.statusCode, 404);
  });
});

test('重复任务复制子任务树、保留日期偏移，撤销移除新实例并拒绝冲突/过期', async () => {
  await withApp(async (app) => {
    const tagRes = await app.api('POST', '/api/tags', { name: '固定支出' });
    const tag = tagRes.json<{ id: string }>();

    const root = await createTask(app, {
      title: '订阅续费',
      dueDate: '2026-01-31',
      recurrenceRule: 'FREQ=MONTHLY',
      tagIds: [tag.id],
      subtasks: ['核对账单', '付款'],
    });
    const [s1, s2] = root.children ?? [];
    assert.ok(s1 && s2);
    const grandchild = await createTask(app, {
      title: '核对明细',
      dueDate: '2026-02-01',
      parentId: s1.id,
    });
    await app.api('PATCH', `/api/tasks/${s1.id}`, { dueDate: '2026-01-30' });
    await app.api('PATCH', `/api/tasks/${s2.id}`, { dueDate: '2026-02-02' });

    const done = await completeTask(app, root.id);
    assert.ok(done.generatedTask);
    const generated = done.generatedTask;
    assert.equal(generated.dueDate, '2026-02-28');
    assert.equal(generated.tags[0]?.name, '固定支出');
    assert.equal(generated.children?.length, 2);
    const [g1, g2] = generated.children ?? [];
    assert.ok(g1 && g2);
    assert.equal(g1.title, '核对账单');
    assert.equal(g1.status, 'todo');
    assert.equal(g1.dueDate, '2026-02-27');
    assert.equal(g2.title, '付款');
    assert.equal(g2.dueDate, '2026-03-02');
    assert.equal(g1.children?.length, 1);
    assert.equal(g1.children?.[0]?.title, '核对明细');
    assert.equal(g1.children?.[0]?.dueDate, '2026-03-01');
    assert.equal(g1.children?.[0]?.status, 'todo');

    // 原任务未完成后代归档，已完成任务保持 done
    const originalDetail = (await app.api('GET', `/api/tasks/${root.id}`)).json<TaskDto>();
    assert.equal(originalDetail.status, 'done');
    assert.equal(originalDetail.children?.[0]?.status, 'archived');
    assert.equal(originalDetail.children?.[0]?.children?.[0]?.status, 'archived');
    assert.equal(originalDetail.children?.[1]?.status, 'archived');
    assert.ok(originalDetail.seriesId);

    // 8 秒内撤销：恢复原任务与后代状态，移除新实例树
    const undo = await app.api('POST', `/api/tasks/${root.id}/undo-complete`);
    assert.equal(undo.statusCode, 200, undo.body);
    const restored = undo.json<{ task: TaskDto }>().task;
    assert.equal(restored.status, 'todo');
    assert.equal(restored.completedAt, null);
    assert.equal(restored.children?.[0]?.status, 'todo');
    assert.equal(restored.children?.[0]?.children?.[0]?.status, 'todo');
    assert.equal(restored.children?.[1]?.status, 'todo');
    assert.equal(restored.seriesId, null);
    assert.equal(restored.occurrenceKey, null);

    assert.equal((await app.api('GET', `/api/tasks/${generated.id}`)).statusCode, 404);
    assert.equal((await app.api('GET', `/api/tasks/${g1.id}`)).statusCode, 404);
    assert.equal((await app.api('GET', `/api/tasks/${g2.id}`)).statusCode, 404);
    const generatedRows = app.ctx.db
      .prepare('SELECT COUNT(*) AS count FROM tasks WHERE series_id = ?')
      .get(generated.seriesId) as { count: number };
    assert.equal(generatedRows.count, 0);

    // 后续实例被修改后撤销被拒
    const doneAgain = await completeTask(app, root.id);
    assert.ok(doneAgain.generatedTask);
    const blockedChild = doneAgain.generatedTask.children?.[0];
    assert.ok(blockedChild);
    const modify = await app.api('PATCH', `/api/tasks/${blockedChild.id}`, {
      title: '已被修改',
    });
    assert.equal(modify.statusCode, 200);
    const conflict = await app.api('POST', `/api/tasks/${root.id}/undo-complete`);
    assert.equal(conflict.statusCode, 409, conflict.body);
    assert.equal(
      (conflict.json() as { error: { code: string } }).error.code,
      'UNDO_CONFLICT',
    );
    const generatedStillThere = (
      await app.api('GET', `/api/tasks/${doneAgain.generatedTask.id}`)
    ).json<TaskDto>();
    assert.equal(generatedStillThere.status, 'todo');
    assert.equal(
      (await app.api('GET', `/api/tasks/${root.id}`)).json<TaskDto>().status,
      'done',
    );

    // 超过 8 秒撤销被拒
    const expiring = await createTask(app, {
      title: '每日打卡',
      dueDate: '2026-05-01',
      recurrenceRule: 'FREQ=DAILY',
    });
    const expiringDone = await completeTask(app, expiring.id);
    app.ctx.db
      .prepare('UPDATE task_completions SET undo_expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 1000).toISOString(), expiringDone.completion.id);
    const expired = await app.api('POST', `/api/tasks/${expiring.id}/undo-complete`);
    assert.equal(expired.statusCode, 409, expired.body);
    assert.equal(
      (expired.json() as { error: { code: string } }).error.code,
      'UNDO_EXPIRED',
    );
    assert.equal(
      (await app.api('GET', `/api/tasks/${expiring.id}`)).json<TaskDto>().status,
      'done',
    );
    assert.ok(
      (await app.api('GET', `/api/tasks/${expiringDone.generatedTask?.id ?? ''}`))
        .statusCode === 200,
    );
  });
});

test('Today 五区聚合：任务/续费/最近文件/统计与私密占位', async () => {
  await withApp(async (app) => {
    const today = await createTask(app, {
      title: '今天任务A',
      dueDate: '2026-03-15',
    });
    const privateToday = await createTask(app, {
      title: '私密任务标题',
      dueDate: '2026-03-15',
      sensitivity: 'private',
      priority: 'high',
    });
    const completedToday = await createTask(app, {
      title: '今天已完成',
      dueDate: '2026-03-15',
    });
    await completeTask(app, completedToday.id);
    const future = await createTask(app, {
      title: '未来任务',
      dueDate: '2026-03-16',
    });
    const overdue1 = await createTask(app, { title: '逾期1', dueDate: '2026-03-13' });
    const overdue2 = await createTask(app, { title: '逾期2', dueDate: '2026-03-14' });
    const overdue3 = await createTask(app, { title: '逾期3', dueDate: '2026-03-12' });
    await createTask(app, {
      title: '今日子任务（不计入顶层）',
      dueDate: '2026-03-15',
      parentId: today.id,
    });

    // 直接写入订阅与文件记录（对应模块 API 在后续里程碑实现）
    const insertSub = app.ctx.db.prepare(
      `INSERT INTO subscriptions
         (id, user_id, name, category, amount_minor, currency, billing_cycle, next_renewal_date,
          auto_renew, status, remind_days_before, account, notes, sensitivity, created_at, updated_at)
       VALUES (?, 'usr_local', ?, '娱乐', ?, 'CNY', 'monthly', ?, 1, ?, 5, ?, ?, ?, ?, ?)`,
    );
    const ts = '2026-03-01T00:00:00.000Z';
    insertSub.run('sub_1', '云盘会员', 2500, '2026-03-18', 'active', '', '', 'normal', ts, ts);
    insertSub.run('sub_2', '远期会员', 9900, '2026-06-01', 'active', '', '', 'normal', ts, ts);
    insertSub.run('sub_3', '暂停会员', 1000, '2026-03-16', 'paused', '', '', 'normal', ts, ts);
    insertSub.run(
      'sub_4',
      '私密订阅名',
      8888,
      '2026-03-20',
      'active',
      'secret@example.com',
      'secret-note',
      'private',
      ts,
      ts,
    );
    insertSub.run('sub_5', '逾期续费', 500, '2026-02-01', 'active', '', '', 'normal', ts, ts);
    insertSub.run('sub_6', '音乐会员', 1200, '2026-03-19', 'active', '', '', 'normal', ts, ts);

    const insertFile = app.ctx.db.prepare(
      `INSERT INTO files
         (id, user_id, original_name, stored_name, mime_type, size_bytes, sha256,
          description, is_favorite, sensitivity, deleted_at, created_at, updated_at)
       VALUES (?, 'usr_local', ?, ?, ?, ?, 'sha', '', ?, ?, ?, ?, ?)`,
    );
    insertFile.run(
      'file_1',
      'report.pdf',
      'stored_1',
      'application/pdf',
      1024,
      1,
      'normal',
      null,
      '2026-03-01T00:00:00.000Z',
      '2026-03-15T10:00:00.000Z',
    );
    insertFile.run(
      'file_2',
      '机密文件.pdf',
      'stored_2',
      'application/pdf',
      2048,
      0,
      'private',
      null,
      '2026-03-01T00:00:00.000Z',
      '2026-03-15T09:00:00.000Z',
    );
    insertFile.run(
      'file_3',
      'notes.txt',
      'stored_3',
      'text/plain',
      512,
      0,
      'normal',
      null,
      '2026-03-01T00:00:00.000Z',
      '2026-03-14T10:00:00.000Z',
    );
    insertFile.run(
      'file_4',
      'old.png',
      'stored_4',
      'image/png',
      4096,
      0,
      'normal',
      null,
      '2026-03-01T00:00:00.000Z',
      '2026-03-13T10:00:00.000Z',
    );
    insertFile.run(
      'file_5',
      'trash.pdf',
      'stored_5',
      'application/pdf',
      100,
      0,
      'normal',
      '2026-03-15T11:00:00.000Z',
      '2026-03-01T00:00:00.000Z',
      '2026-03-15T11:00:00.000Z',
    );

    type TodayDto = {
      date: string;
      timezone: string;
      quickAdd: { defaultListId: string };
      tasks: {
        items: Array<Record<string, unknown>>;
        total: number;
        previewLimit: number;
        todayCount: number;
        overdueCount: number;
      };
      renewals: {
        items: Array<Record<string, unknown>>;
        total: number;
        previewLimit: number;
      };
      files: {
        items: Array<Record<string, unknown>>;
        total: number;
        previewLimit: number;
      };
      stats: {
        openTasks: number;
        todayTotal: number;
        todayCompleted: number;
        overdue: number;
        completionRate: number;
        activeSubscriptions: number;
        filesCount: number;
      };
    };

    const defaultRes = await app.api('GET', '/api/today?date=2026-03-15');
    assert.equal(defaultRes.statusCode, 200, defaultRes.body);
    const defaultToday = defaultRes.json<TodayDto>();
    assert.equal(defaultToday.date, '2026-03-15');
    assert.equal(defaultToday.timezone, 'Asia/Shanghai');
    assert.equal(defaultToday.quickAdd.defaultListId, 'list_inbox');
    assert.equal(defaultToday.tasks.previewLimit, 3);
    assert.equal(defaultToday.tasks.items.length, 3);
    assert.equal(defaultToday.tasks.total, 5);
    assert.equal(defaultToday.tasks.todayCount, 2);
    assert.equal(defaultToday.tasks.overdueCount, 3);
    assert.equal(defaultToday.renewals.items.length, 3);
    assert.equal(defaultToday.renewals.total, 4);
    assert.equal(defaultToday.files.items.length, 3);
    assert.equal(defaultToday.files.total, 4);
    assert.equal(defaultToday.stats.openTasks, 7);
    assert.equal(defaultToday.stats.todayTotal, 3);
    assert.equal(defaultToday.stats.todayCompleted, 1);
    assert.equal(defaultToday.stats.overdue, 3);
    assert.equal(defaultToday.stats.completionRate, 33);
    assert.equal(defaultToday.stats.activeSubscriptions, 5);
    assert.equal(defaultToday.stats.filesCount, 4);

    const fullRes = await app.api('GET', '/api/today?date=2026-03-15&limit=10');
    assert.equal(fullRes.statusCode, 200, fullRes.body);
    const fullToday = fullRes.json<TodayDto>();
    assert.equal(fullToday.tasks.items.length, 5);
    const itemIds = fullToday.tasks.items.map((item) => item.id);
    // 逾期按日期升序，随后今日任务按优先级（私密任务 high 在前）
    assert.deepEqual(itemIds, [
      overdue3.id,
      overdue1.id,
      overdue2.id,
      privateToday.id,
      today.id,
    ]);
    const maskedTask = fullToday.tasks.items.find((item) => item.id === privateToday.id);
    assert.equal(maskedTask?.masked, true);
    assert.equal(maskedTask?.title, '私密任务');
    const normalTask = fullToday.tasks.items.find((item) => item.id === today.id);
    assert.equal(normalTask?.masked, false);
    assert.equal(normalTask?.title, '今天任务A');
    assert.ok(!fullRes.body.includes('私密任务标题'));

    assert.equal(fullToday.renewals.items.length, 4);
    assert.deepEqual(
      fullToday.renewals.items.map((item) => item.id),
      ['sub_5', 'sub_1', 'sub_6', 'sub_4'],
    );
    const normalSub = fullToday.renewals.items.find((item) => item.id === 'sub_1');
    assert.equal(normalSub?.amountMinor, 2500);
    assert.equal(normalSub?.currency, 'CNY');
    assert.equal(normalSub?.autoRenew, true);
    const maskedSub = fullToday.renewals.items.find((item) => item.id === 'sub_4');
    assert.equal(maskedSub?.masked, true);
    assert.equal(maskedSub?.name, '私密订阅');
    assert.equal(maskedSub?.amountMinor, undefined);
    assert.ok(!fullRes.body.includes('私密订阅名'));
    assert.ok(!fullRes.body.includes('secret@example.com'));
    assert.ok(!fullRes.body.includes('secret-note'));

    assert.equal(fullToday.files.items.length, 4);
    assert.deepEqual(
      fullToday.files.items.map((item) => item.id),
      ['file_1', 'file_2', 'file_3', 'file_4'],
    );
    const maskedFile = fullToday.files.items.find((item) => item.id === 'file_2');
    assert.equal(maskedFile?.masked, true);
    assert.equal(maskedFile?.name, '私密文件');
    assert.equal(maskedFile?.sizeBytes, undefined);
    const normalFile = fullToday.files.items.find((item) => item.id === 'file_1');
    assert.equal(normalFile?.name, 'report.pdf');
    assert.equal(normalFile?.mimeType, 'application/pdf');
    assert.ok(!fullRes.body.includes('机密文件.pdf'));
    assert.ok(!fullRes.body.includes('trash.pdf'));

    // 未来任务不影响今日统计
    const futureDetail = (await app.api('GET', `/api/tasks/${future.id}`)).json<TaskDto>();
    assert.equal(futureDetail.dueDate, '2026-03-16');
  });
});
