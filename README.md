# Daydeck

自托管的个人人生助理 Web App（单用户、局域网优先）。当前仓库处于 **V0 基线**阶段：完成工程骨架、设计令牌、页面外壳与视觉回归基线，业务功能在各阶段逐步落地。

> V1 开发中：认证与会话（首次设置、登录/登出、CSRF、限流、改密）已接入服务端与前端登录门禁；任务/订阅等业务 CRUD 仍在迁移中，V0 页面交互暂保持演示态。

V0 已包含：

- 按 `product-preview.html` 新版页面重建的前端（React 19）：Today、待办任务、订阅与会员（含资产与凭证）、设置、通知中心、Agent 控制台、日历预览，以及内置导航页演示视图（卡片/分组管理、Agent 四步整理、Lumo 预留）；导航页与文件柜入口以 `<iframe>` 加载外部服务地址（默认 SunPanel `http://localhost:3002`、OpenList `http://localhost:5244`，可在设置中修改）
- 所有交互沿用预览稿的演示态：日期固定为 2026-12-15；任务、订阅、通知等状态保存在前端内存，外部服务地址、资产与凭证、Agent 模板与设置持久化到浏览器 `localStorage`（无业务写接口、无登录）
- Fastify 5 + TypeScript 服务端：SQLite 迁移、健康检查、每日数据库备份、手动备份接口、静态前端托管与 SPA 回退
- 浅色 / 深色主题与移动端 360px 底部导航；30 张 Playwright 视觉基线（5 个稳定页面 × 2 主题 × 3 视口）
- 多阶段 Dockerfile + 生产 `docker-compose.yml`（默认端口 **8916**，x86_64 / `linux/amd64`，持久化 `/data`）

> 登录、真实业务 CRUD、上传、提醒推送、回收站等属于 V1/V1.1/V2，见文末「阶段范围」。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 运行时 | Node.js 24（见 `.nvmrc`） |
| 服务端 | Fastify 5、TypeScript、Zod、better-sqlite3（SQLite WAL）、node-cron、dotenv |
| 前端 | React 19、TypeScript、Vite、原生 CSS（`web/src/styles/preview.css` 自 `product-preview.html` 完整迁移） |
| 包管理 | pnpm 12（`pnpm-lock.yaml` 严格锁文件，`packageManager: pnpm@12.30.1`） |
| 视觉回归 | Playwright（默认使用系统 Microsoft Edge / `msedge` 通道，可用 `PLAYWRIGHT_CHANNEL` 覆盖） |
| 部署 | 多阶段 Dockerfile + docker-compose.yml，单容器、仅暴露一个 HTTP 端口 |
| 许可 | MIT（见 `LICENSE`） |

## 目录结构

```text
.
├─ Dockerfile / docker-compose.yml   # 生产镜像与单服务编排
├─ docs/
│  ├─ design/tokens.md               # 设计令牌说明
│  ├─ design/visual-baseline.md      # 视觉基线矩阵、固定条件与审查规则
│  ├─ design/screenshots/            # 30 张基线截图（纳入 git）
│  ├─ licenses.md                    # 依赖与复制组件许可证清单
│  ├─ research/market-benchmarks.md  # 待办/订阅同类产品调研与可采纳建议
│  ├─ plans/v1-plan.md               # V1 版本计划（范围、验收、依赖与风险）
│  └─ agent/templates/               # V1.1 Agent 模板示例
├─ scripts/                          # 许可证扫描、冒烟测试、VAPID 密钥生成
├─ server/                           # Fastify 服务端
│  ├─ migrations/                    # 编号 SQL 迁移（001_init / 002_seed_v0）
│  └─ src/                           # config、db、backup、scheduler、routes/health、app、index
├─ tests/                            # Playwright 冒烟与视觉测试
├─ web/                              # React 前端（按 product-preview.html 重建）
│  └─ src/
│     ├─ app/store.tsx               # 全局状态、路由 hash、演示交互与 window.DaydeckAgent 桥接
│     ├─ components/                 # Shell（侧栏/顶栏/移动导航）、TaskRowView、Overlays、Sprite
│     ├─ lib/                        # types.ts / data.ts（演示数据）/ storage.ts（localStorage）
│     ├─ pages/                      # 9 个视图页面（含内置导航页演示与日历预览）
│     └─ styles/                     # preview.css（预览稿样式）/ index.css
├─ product-preview.html              # 新版 UI 设计与交互来源；仅作参考，不参与构建或镜像
└─ pnpm-workspace.yaml / pnpm-lock.yaml
```

## 本地开发

环境要求：Node.js 24、Corepack（随 Node 提供）。首次使用先启用 pnpm：

```bash
corepack enable
pnpm install --frozen-lockfile
```

启动开发环境（服务端 `tsx watch` + 前端 Vite HMR，两者并行）：

```bash
pnpm dev
```

- 前端：<http://localhost:5173>（`/api` 已代理到 `http://127.0.0.1:8916`），CSS/UI 改动 2 秒内可见
- 服务端：<http://127.0.0.1:8916>，健康检查 <http://127.0.0.1:8916/api/health>
- 开发环境默认使用仓库根目录 `./data`；未设置 `SESSION_SECRET` 时会生成临时密钥并告警（重启失效）

构建并以生产模式启动（本地验证用）：

```bash
pnpm build
# 先复制 .env.example 为 .env 并填写 SESSION_SECRET（生产模式必填，至少 32 个字符）
pnpm start
```

常用脚本：

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 开发模式（后端 watch + Vite HMR） |
| `pnpm build` | 构建服务端与前端产物（`server/dist`、`web/dist`） |
| `pnpm start` | 运行已构建的服务端 |
| `pnpm typecheck` | 全仓库 TypeScript 类型检查 |
| `pnpm license:check` | 扫描依赖许可证，拒绝 GPL/AGPL/LGPL/SSPL/UNLICENSED/NOASSERTION |
| `pnpm test:api` | 服务端 API 集成测试（认证/会话/CSRF/限流/改密 + 任务/子任务/清单标签/重复任务/完成撤销/Today 聚合 + 订阅 CRUD/汇总/续费撤销 + 提醒引擎/站内通知 + 文件柜文件夹/上传/预览/下载/缩略图/软删除 + 回收站列表/恢复/立即清理/30 天过期清理/脱敏日志 + 导航分组卡片/排序/URL 校验 + 设置持久化/数据导出 JSON 与 CSV + Lumo 集成占位） |
| `pnpm test:smoke` | 冒烟测试：构建产物启动、健康检查、迁移幂等、认证后备份、重启后数据保留（需先 `pnpm build`） |
| `pnpm test:restore` | 恢复与升级演练：备份 → 停服 → 恢复数据库 → 缺少/孤儿文件校验与清理 → 重启后任务/订阅/文件校验；并验证 V0 数据库升级到 V1 数据保留（需先 `pnpm build`） |
| `pnpm verify:data` | 校验 `DATA_DIR` 中数据库文件记录与 `/data/files`、`/data/thumbs` 实体一致；加 `-- --clean-orphans` 清理孤儿文件，加 `-- --data-dir <目录>` 指定数据目录 |
| `pnpm test:visual` | Playwright 登录门禁测试 + 10 条页面交互测试 + 30 张视觉基线校验 |
| `pnpm test:visual:update` | 重新生成视觉基线（UI 改动时使用） |
| `pnpm vapid:generate` | 生成 Web Push VAPID 密钥对 |

## 前端页面与交互说明（与 `product-preview.html` 一致）

- **视图与路由**：`today`、`nav`、`tasks`、`subscriptions`、`files`、`settings`、`notifications`、`agent`、`calendar`；切换页面时同步 `#/<page>`（如 `#/tasks`、`#/settings`），刷新可直达对应视图；`?theme=light|dark` 控制初始主题
- **导航页 / 文件柜**：点击侧栏入口后分别激活 `#view-navframe` / `#view-filesframe`，由 `<iframe id="navframe">` / `<iframe id="filesframe">` 加载设置中的外部地址（默认 `http://localhost:3002` 与 `http://localhost:5244`）；设置页「外部服务地址」会校验完整 `http(s)` 地址并写入 `localStorage` 的 `daydeck_external_urls`
- **内置导航页演示视图**：`NavPage` 保留预览稿的卡片/分组增删改、拖拽排序、私密卡片展开、搜索过滤、Lumo 预留弹窗与 Agent 四步批量导入（`window.open` 外链仍指向外部地址）；它按预览稿保留在页面 DOM 中，正常导航入口加载 iframe
- **演示状态与持久化**：任务（Today / 任务页 / 子任务 / 多选批量 / 日历筛选）、订阅（筛选、排序、模拟器、续费、新增）、通知逐条处理、资产与凭证、Agent 控制台（模板、日志、确认与撤销）均为预览稿同款前端演示逻辑；其中 `daydeck_assets`、`daydeck_agent_templates`、`daydeck_agent_settings`、`daydeck_external_urls` 写入 `localStorage`
- **Agent 桥接**：控制台页面初始化 `window.DaydeckAgent`（`addTodo`、`listRenewals`、`renewSubscription`、`processNotifications`、`listNavCards`、`listFiles`、`getSnapshot`），与预览稿保持相同接口与返回值
- **Lumo 边界**：导航页「Lumo 记账」仅为契约说明与禁用按钮（`启用同步（V2）`），不读取或写入任何账本数据
- **无业务写接口**：以上数据均不写入服务端 SQLite；真实的登录、CRUD、上传与提醒属于后续阶段

## 环境变量

配置文件模板为 `.env.example`（复制为 `.env` 后修改；`.env` 已被 git 忽略，**不要提交密钥**）。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` 时启用生产校验；Docker 镜像固定为 `production` |
| `HOST` | `0.0.0.0` | 监听地址 |
| `PORT` | `8916` | 服务端口（Docker / compose 固定 `8916`） |
| `DATA_DIR` | 本地 `./data`；容器 `/data` | SQLite、上传文件、缩略图、备份所在目录 |
| `SESSION_SECRET` | 无 | **生产必填**，至少 32 个字符；开发环境缺省时生成临时密钥并告警 |
| `TZ` | `Asia/Shanghai` | 单用户时区，用于「今天」、备份文件名与 cron 调度 |
| `APP_URL` | `http://localhost:8916` | 对外访问地址（用于链接 / Cookie，V1 起生效），反向代理时填实际 HTTPS 地址 |
| `LOG_LEVEL` | `info` | `fatal` / `error` / `warn` / `info` / `debug` / `trace` / `silent` |
| `REMINDER_CRON` | `*/5 * * * *` | 任务提醒轮询周期（已接入提醒引擎，按 `TZ` 计算提醒时刻） |
| `OVERDUE_CRON` | `0 9 * * *` | 每日逾期摘要生成时间 |
| `RENEWAL_CRON` | `0 9 * * *` | 每日订阅续费提醒生成时间 |
| `RECYCLE_CRON` | `0 4 * * *` | 每日回收站 30 天过期物理清理时间（清理前写脱敏日志，文件仅在此时删除 `/data/files` 与 `/data/thumbs`） |
| `MAX_UPLOAD_BYTES` | `209715200`（200MB） | 单个上传文件大小上限（文件柜，最大 2GB） |
| `BACKUP_CRON` | `0 3 * * *` | 每日数据库备份时间 |
| `BACKUP_KEEP` | `7` | 备份保留份数 |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | 无 | 可选，Web Push（V1 起使用），由 `pnpm vapid:generate` 生成 |
| `AI_ENDPOINT` / `AI_MODEL` / `AI_API_KEY` / `AI_TIMEOUT_MS` / `AI_MAX_FILES_PER_JOB` | 无 / 无 / 无 / `60000` / `50` | 可选，Agent 作业（V1.1 起使用）；未配置时 Agent 入口不启用 |

生成 `SESSION_SECRET`：

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

## Docker 部署（x86_64 / amd64）

镜像为多阶段构建：`node:24-bookworm-slim` 上安装依赖并构建前后端，再通过 `pnpm deploy --prod` 只保留生产依赖与产物；运行阶段仅包含编译结果、生产依赖（`better-sqlite3` 自带 `linux-x64` 预编译二进制）和前端静态文件。容器以 root 运行（便于 NAS 上 `./data:/data` 绑定目录直接写入）。`docker-compose.yml` 默认使用国内镜像站：基础镜像走 DaoCloud（`docker.m.daocloud.io/library/node:24-bookworm-slim`），npm 依赖走 npmmirror（`https://registry.npmmirror.com`）；两者都可在 `.env` 中覆盖。

### 部署步骤

1. 准备环境变量（compose 会读取同目录 `.env`，`SESSION_SECRET` 缺失会直接报错）：

   ```bash
   cp .env.example .env
   # 编辑 .env：填写 SESSION_SECRET；如通过反向代理访问，把 APP_URL 改为实际 HTTPS 地址
   ```

2. 构建并启动（在仓库根目录）：

   ```bash
   docker compose up -d --build
   ```

   如需在非 x86 机器上交叉构建（compose 已声明 `platform: linux/amd64`）：

   ```bash
   docker build --platform linux/amd64 -t daydeck:0.1.0 .
   ```

   国内镜像站可在 `.env` 中取消注释并覆盖，也可临时用环境变量传入：

   ```bash
   NODE_IMAGE=docker.1ms.run/library/node:24-bookworm-slim \
   NPM_REGISTRY=https://registry.npmmirror.com \
   docker compose up -d --build
   ```

   直接 `docker build` 时对应的参数：

   ```bash
   docker build --platform linux/amd64 \
     --build-arg NODE_IMAGE=docker.m.daocloud.io/library/node:24-bookworm-slim \
     --build-arg NPM_REGISTRY=https://registry.npmmirror.com \
     -t daydeck:0.1.0 .
   ```

3. 验证：

   ```bash
   docker compose ps                       # STATUS 应为 healthy
   curl http://127.0.0.1:8916/api/health   # 返回 {"status":"ok", ...}
   docker compose logs -f daydeck
   ```

4. 浏览器访问 `http://<NAS-IP>:8916`。

更简单的方式（推荐）：仓库提供 `deploy.sh`，自动创建 `.env`、生成随机 `SESSION_SECRET` 并调用 compose，一条命令完成部署：

```bash
sh deploy.sh
# 如需指定访问地址：
APP_URL=http://192.168.1.10:8916 sh deploy.sh
```

`docker-compose.yml` 关键配置：

- 端口仅映射 `8916:8916`，容器内只暴露一个 HTTP 端口；公网访问不在 V1 范围内，由飞牛 fnOS 的 HTTPS 反向代理提供安全入口
- 数据卷 `./data:/data`；删除并重建容器后 `/data` 中数据仍在
- 健康检查通过 `node` 内置 `fetch` 请求 `/api/health`（镜像不依赖 curl）
- `restart: unless-stopped`，`TZ=Asia/Shanghai`

升级镜像：

```bash
docker compose up -d --build
```

修改宿主机映射端口时，同时调整 `ports`（例如 `"9000:8916"`）与 `.env` 中的 `APP_URL`，容器内端口保持 `8916`。

## 备份与恢复

### 备份策略

- **数据库**：每日 03:00（`BACKUP_CRON`，按 `TZ`）通过 SQLite 在线备份 API 写入 `/data/backups/lumen-YYYY-MM-DD.db`，按 `BACKUP_KEEP`（默认 7 份）自动轮转，保留最近 7 份
- **手动备份**（V0 运维接口，仅限局域网使用，V1 起纳入鉴权）：

  ```bash
  curl -X POST http://<NAS-IP>:8916/api/data/backup
  # 生成 /data/backups/lumen-YYYY-MM-DD-HHMMSS.db
  ```

- **上传文件与缩略图**：本应用**只备份数据库**，不备份 `/data/files` 与 `/data/thumbs`。请在飞牛 NAS 的备份计划中每日 03:30 备份这两个目录，与 03:00 的数据库备份配套；整体恢复点目标（RPO）不超过 24 小时

`/data` 结构：

```text
./data
├─ lumen.db       # 数据库（运行时还有 lumen.db-wal / lumen.db-shm）
├─ files/         # 原始上传文件
├─ thumbs/        # 缩略图
└─ backups/       # 数据库备份
```

### 恢复演练步骤（交付前必须完成一次）

> 演练顺序：数据库备份 + NAS 文件备份 → 停服 → 恢复 → 数据校验。任何步骤都不要删除整个 `/data`。

1. **停服**：

   ```bash
   docker compose stop daydeck
   ```

2. **保留故障现场**（可选但推荐）：

   ```bash
   cp ./data/lumen.db ./data/lumen.db.broken-$(date +%Y%m%d%H%M%S)
   ```

3. **恢复数据库**：选择一份备份（例如 `lumen-2026-12-20.db`），复制为 `/data/lumen.db`，并删除旧的 WAL/SHM 文件：

   ```bash
   cp ./data/backups/lumen-2026-12-20.db ./data/lumen.db
   rm -f ./data/lumen.db-wal ./data/lumen.db-shm
   ```

4. **恢复文件**：把 NAS 备份中的 `files/` 与 `thumbs/` 还原到 `./data/files`、`./data/thumbs`（与第 3 步数据库备份时间点匹配）。

5. **启动并校验**：

   ```bash
   docker compose start daydeck
   docker compose ps
   curl http://127.0.0.1:8916/api/health   # status=ok、db.ok=true、storage.writable=true
   ```

   登录页面（V1 起）抽查任务、订阅、文件条目与磁盘文件是否一一对应。

6. **清理孤儿文件并校验缺失文件**（数据库有记录但磁盘无文件 / 磁盘有实体但数据库无记录）：

   仓库内提供 `scripts/verify-data.mjs`（`pnpm verify:data`），在宿主机或容器内均可执行；校验输出 JSON 报告，`missingFiles`/`missingThumbs` 为空且 `orphanFiles`/`orphanThumbs` 为空、`integrity=ok` 时退出码为 0：

   ```bash
   # 宿主机（DATA_DIR 指向绑定的 ./data）
   node scripts/verify-data.mjs --data-dir ./data
   # 容器内（先构建镜像内脚本可用 node 直接运行宿主机挂载目录）
   docker compose exec daydeck node /app/scripts/verify-data.mjs --data-dir /data
   # 确认缺失为空后，一键清理孤儿实体文件并重新校验
   docker compose exec daydeck node /app/scripts/verify-data.mjs --data-dir /data --clean-orphans
   ```

   - 也可以使用等价的只读 SQL 检查（不依赖仓库脚本）：

   ```bash
   docker compose exec daydeck node -e "
   const Database = require('/app/server/node_modules/better-sqlite3');
   const fs = require('node:fs');
   const path = require('node:path');
   const db = new Database('/data/lumen.db', { readonly: true });
   const rows = db.prepare('SELECT stored_name FROM files').all();
   const expected = new Set(rows.map((r) => r.stored_name));
   const actual = fs.readdirSync('/data/files');
   const missing = rows.filter((r) => !fs.existsSync(path.join('/data/files', r.stored_name))).map((r) => r.stored_name);
   const orphans = actual.filter((name) => !expected.has(name));
   console.log(JSON.stringify({ missing, orphans }, null, 2));
   "
   ```

   - `missing` 为空、`orphans` 为空表示数据库与文件完全一致；`missing` 非空需从 NAS 备份补齐对应文件再复查
   - `--clean-orphans` 只删除 `files/` 与 `thumbs/` 中不在数据库记录内的文件（拒绝路径分隔符与 `..`），清理后再次校验应返回 `ok: true`
   - 本地可执行 `pnpm build && pnpm test:restore` 在临时目录自动完成「备份 → 停服 → 恢复 → 缺文件检测 → 孤儿清理 → 重启校验」以及「V0 数据库升级到 V1 数据保留」演练，不会触碰真实 `./data`

7. **恢复完成**：重新执行 `curl http://127.0.0.1:8916/api/health` 并记录演练时间、备份文件名与校验结果。

## 热更新与开发流程

- **开发热更新**：`pnpm dev` 下 Vite HMR 让前端样式/组件改动在 2 秒内可见；服务端由 `tsx watch` 自动重启。前端 `vite.config.ts` 将 `/api` 代理到 `127.0.0.1:8916`，无需额外配置跨域
- **生产更新**：拉取代码后执行 `pnpm build` 与测试，再 `docker compose up -d --build` 重建容器；`/data` 卷保持不变
- **依赖变更**：使用 pnpm 安装并提交更新后的 `pnpm-lock.yaml`；`pnpm-workspace.yaml` 的 `allowBuilds` 控制允许执行安装脚本的包（`better-sqlite3`、`esbuild`）
- **数据库迁移**：在 `server/migrations/` 新增下一个编号的 SQL 文件（如 `003_xxx.sql`），语句需幂等（`IF NOT EXISTS` 等）；已应用的迁移文件不要修改。启动时自动执行未应用迁移，健康检查会返回已应用版本列表

## 设计令牌与视觉基线

- **样式来源**：`web/src/styles/preview.css` 从 `product-preview.html` 的内联样式完整迁移，由 `web/src/styles/index.css` 引入；旧版 `tokens.css` / `app.css` 已移除，`docs/design/tokens.md` 保留设计令牌的语义约定
- **视觉基线位置**：`docs/design/screenshots/`，共 30 张：`today / tasks / subscriptions / settings / agent` 5 个页面 × 浅/深主题 × 3 个视口（`360x800`、`768x1024`、`1280x800`），文件名为 `<theme>-<page>-<width>x<height>.png`。导航页/文件柜由 iframe 加载外部服务，不纳入像素基线，改由冒烟用例验证 iframe 地址切换
- **固定条件**（详见 `docs/design/visual-baseline.md`）：演示数据固定（`web/src/lib/data.ts`）、时区 `Asia/Shanghai`、语言 `zh-CN`、主题通过 `?theme=` 强制、`reducedMotion: 'reduce'`、`maxDiffPixelRatio: 0.01`、`threshold: 0.2`、设备像素比 1；Playwright 默认使用系统 `msedge` 通道（Chromium 内核）
- **使用方式**：

  ```bash
  pnpm build
  pnpm test:visual:update   # 仅在有意修改 UI 后重新生成基线，并与改动一起提交
  pnpm test:visual          # 校验冒烟交互用例与基线（自动启动/复用 8916 端口服务）
  ```

- **审查规则**：UI 改动必须同时提交更新后的基线截图；不允许无说明修改阈值、视口或固定数据。当前基线在 Windows + Edge（Chromium）下生成，且已与 `product-preview.html` 逐页像素对比一致；Linux 字体抗锯齿可能存在亚像素差异，若需跨平台以 CI 结果为准应在 PR 中说明

## 许可证与 CI

- 工程代码为 MIT（`LICENSE`）。`pnpm license:check` 扫描已安装依赖许可证并拒绝不兼容许可；复制进仓库的组件来源见 `docs/licenses.md`
- GitHub Actions 工作流见 `.github/workflows/ci.yml`：
  - `verify`（ubuntu-latest）：`pnpm install --frozen-lockfile` → `pnpm typecheck` → `pnpm build` → `pnpm license:check` → `pnpm test:smoke`
  - `visual`（windows-latest）：使用系统已安装的 Microsoft Edge（`msedge` 通道，可通过 `PLAYWRIGHT_CHANNEL` 覆盖）运行 `pnpm exec playwright test tests/visual.spec.ts`，与当前基线生成环境（Windows + Edge/Chromium）保持一致

## 与 Lumo / 旧 Lumen 的边界声明

- 本工程是独立的新项目，**与 Lumo 记账软件、旧 Lumen Flutter 归档（GPL-3.0）无任何源码复用关系**，仓库不包含其源码或二进制
- 不读取 Lumo 的账本文件或工程目录；仅参考其设计系统形成本项目的设计令牌（见 `docs/licenses.md`）
- 导航页的「Lumo」入口在 V1 为纯占位，V2 的只读同步需要用户主动提供导出数据后另行设计
- 根目录的 `product-preview.html` / `preview.html` 为产品预览稿，新版前端按其页面结构、样式与交互在 `web/src` 中重建；预览文件本身不参与前端构建，也不进入 Docker 镜像（已列入 `.dockerignore`）

## 阶段范围

| 阶段 | 内容 |
| --- | --- |
| **V0（当前）** | 项目骨架、pnpm 锁文件、Docker 双配置、30 张 Playwright 基线、README；前端按 `product-preview.html` 重建完整演示页面与交互（Today、待办任务、订阅与会员/资产凭证、设置、通知中心、Agent 控制台、日历预览、内置导航演示；导航/文件柜 iframe 外部入口），演示状态存于前端内存与 `localStorage`，不含登录与业务写入 |
| V1 | 登录与安全（cookie/CSRF/会话）、Today、待办任务、订阅与会员、文件柜、导航页、回收站、站内通知、备份恢复演练、Lumo 占位入口 |
| V1.1 | 日历、任务模板、命令面板、批量操作、CSV 完善、Agent 模板与批量导入 |
| V2 | 多用户、2FA、全文搜索、PWA、可选 AI 标签、Lumo 记账只读同步 |
