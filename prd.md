# Daydeck 人生助理 App — 产品需求文档（PRD）

| 项目 | 内容 |
| --- | --- |
| 产品名称 | **Daydeck**（对外名）；`lumen` 仅作仓库目录名与数据库文件名 |
| 文档版本 | v1.3（含导航页、Agent 接入与 Lumo 接入预留） |
| 编写日期 | 2026-12-15 |
| 产品形态 | 部署在个人 NAS 上的自托管 Web App（Docker） |
| 目标用户 | 作者本人，单用户；多用户隔离延后至 V2 设计 |
| 当前阶段 | **先做 V0 基线**；V1 不设完成日期；每周投入 10–20 小时 |
| 文档状态 | V0 可启动；V1 新增导航页；V1.1 增加 Agent 模板整理批量导入；Lumo 记账仅做扩展入口预留；其余阶段问题见 §11 |

---

## 0. 决策来源与变更摘要

本版整合了以下输入：

1. `D:\linshi\traecost`：Android 记账软件 **Lumo**（Kotlin + Compose、MIT、纯本地），其设计令牌、动效四档、截图缺失导致的返工教训。
2. `D:\lum\知识库`：封存的 Flutter **旧 Lumen**（jotsy 改造、GPL-3.0）归档、隐私分级、目标—计划—复盘结构。
3. `ui-library-research.md`：UI 库与动效站点调研；选定 shadcn/ui 为基座。
4. 三轮需求澄清：产品名、金额精度、子任务层级、导航、视觉风格等全部确认。
5. Sunpanel 参考：`192.168.1.4:3002` 直接访问返回 404，改用本地保存的 `_sp_v1_app.js`、`_sp_v1_userconfig.json` 与导航页截图还原其结构与交互；本版新增的导航页参考其「顶栏 + 搜索 + 分组图标卡片 + 时钟/系统状态」布局。

相对上一版的关键变更：

| 变更点 | 上一版 | 本版 |
| --- | --- | --- |
| 产品名 | Lumen（待定） | **Daydeck** |
| 金额存储 | REAL 浮点 | **按币种最小货币单位存整数** |
| 子任务 | 仅一层 | **无限层级** |
| 开发节奏 | V1 目标 2–3 周 | **先 V0，V1 不排期** |
| 包管理器 | npm | **pnpm + 严格锁文件** |
| 底层原语 | 未定 | **Base UI** |
| 开发态 | dev server 泛称 | **宿主机 `pnpm dev`** |
| 视觉回归 | 手工基线 | **Playwright 截图，硬门槛** |
| 访问与备份 | 预留公网 | **仅局域网，仅备份数据库** |
| 导航 | 未明确 | **底部 4 Tab + 我的抽屉，日历占位** |
| 评审修订 | — | **更新运行时基线、通知幂等模型、阶段验收及安全边界** |
| 需求确认 | — | **V1 站内通知必需；Push 可选；确认任务、文件、币种、浏览器与备份默认值** |
| 导航页 | 无 | **V1 新增；参考 Sunpanel 的顶栏/搜索/分组卡片布局，作为独立页面入口** |
| Agent 接入 | 无 | **V1.1 新增可配置模板与 AI 整理后批量导入；V1 仅预留入口** |
| Lumo 记账接入 | 完全不接入 | **V1 仅做扩展入口与数据契约预留；实际同步延后，不引入记账功能** |

> 本工程与 Lumo 记账软件、旧 Lumen Flutter 归档无关，不复用其源码；新工程 LICENSE 为 MIT。

---

## 1. 产品背景与目标

### 1.1 背景

当前个人工具体系存在四个缺口：

1. **记账软件安卓独占**：Lumo 是纯本地 Android App（无 `INTERNET` 权限），无法在 PC / iOS 上自然使用。
2. **知识库强依赖 AI 整理**：`D:\lum\知识库` 有约 1,556 个文件，靠「喂材料 → AI 产出 → 待审 → 入库」流水线运转，产出是结构化笔记而非直观文件集合。
3. **待办无处安放**：记账软件与知识库都不解决任务收集、提醒、完成闭环；知识库中的「待核清单」只是文档。
4. **订阅与余额不该混入财产账目**：软件会员、AI 订阅、各类账户余额属于「持续支出与权益」，不属于资产负债记账。

两个既有项目都因**视觉反馈慢、缺判定依据**而严重返工：Lumo 的 `设计/qa/` 基线 0/35 张、卡面约 30 次提交仍未定稿；旧 Lumen 的最大时间浪费是「构建 2.5 分钟 + 安装 + 肉眼确认 + 口头描述」。因此新项目把**热更新、设计令牌、截图基线**作为前置条件，而非事后补充。

### 1.2 产品目标

- **G1 一屏总览**：打开 Today 就知道今天要做什么、有什么要续费、文件在哪。
- **G2 低摩擦记录**：随手添加待办和订阅，不打断当前操作。
- **G3 可靠提醒**：NAS 上的服务持续运行；V1 提供站内提醒，Push 可在后续启用，邮件不属于 V1 必需范围。
- **G4 所见即所得文件柜**：上传即归档，按文件夹/标签/文件名找回，不依赖 AI。
- **G5 可持续改动**：代码归属自己、热更新秒级、视觉改动有基线可对照，避免重蹈旧项目覆辙。
- **G6 统一导航入口**：提供类 Sunpanel 的导航页，集中管理常用服务、快捷搜索与状态信息。
- **G7 受控 AI 整理**：通过可配置模板把文件交给 AI 整理成结构化结果，经用户确认后批量导入，不做无模板自动改写。
- **G8 可扩展记账入口**：保留 Lumo 记账内容接入点，未来可在不混入财产账目的前提下扩展只读同步。

### 1.3 非目标

| 不做的事 | 原因 |
| --- | --- |
| 记账、资产负债、净值统计 | Lumo 继续承担，新 App 不接管财产数据 |
| 无模板的 AI 自动整理 / 自动打标签 / 笔记生成 / 目标复盘 | 知识库承担；文件柜只做执行层。Agent 接入仅按用户定义模板执行，且需确认后批量导入 |
| 原生 Android / iOS 客户端 | V1 以 Web 覆盖安卓、PC 和 iOS Safari；暂不做原生端 |
| 多用户协作、权限分享、公网暴露 | 个人使用，V1 仅局域网；V2 启用前需完成全量租户隔离与迁移 |
| 自动迁移旧数据 | 用户确认完全重新开始，旧数据仅作参考 |
| 复用旧 Lumen / jotsy 源码 | 旧项目为 GPL-3.0 衍生，许可不兼容 |
| V1 真实同步 Lumo 记账数据 | 仅预留扩展入口与数据契约；不接管账目，不混入资产统计 |

---

## 2. 目标用户与使用场景

### 2.1 目标用户

**作者本人（单用户）**：

- 技术能力足以维护飞牛 fnOS 上的 Docker 服务与环境变量；
- 使用安卓手机、PC 浏览器访问，将来可能增加 iOS 设备；
- 重视「能自己改」胜过「功能多」；
- 对 UI 反馈的期望是明确、可对照的，不接受纯形容词式评价；
- 每周可投入 10–20 小时开发时间。

### 2.2 使用场景

| 编号 | 场景 | 描述 |
| --- | --- | --- |
| S1 | 早晨规划 | 打开 Today，一屏看到今日到期、逾期任务、7 天内续费、最近文件与统计条 |
| S2 | 快速收集 | 在顶部输入框回车添加待办，再补日期/优先级；可展开完整表单设提醒 |
| S3 | 订阅管理 | 记录 AI 订阅月费与额度，查看年化支出；续费前 3 天收到提醒；标记已续费后自动推进 |
| S4 | 文件归档 | 上传合同、截图、PDF，放入文件夹、打标签，按名称/标签找回并预览 |
| S5 | 提醒兜底 | NAS 上 cron 持续运行；打开应用时可查看站内提醒，浏览器关闭时 Push 属于可选增强 |
| S6 | 误操作反悔 | 误点完成或误删后，通过撤销或回收站恢复，无需重新录入 |
| S7 | 私密信息管理 | 私密任务/文件在 Today 与通知中只显示占位，登录后在本页查看 |
| S8 | 服务导航 | 打开导航页，按分组浏览常用服务，搜索并一键打开，查看时钟与 NAS 状态 |
| S9 | Agent 批量整理 | 选择一批文件与模板 → 交给 AI 按模板整理 → 预览结构化结果 → 确认批量导入到任务/订阅/文件柜 |
| S10 | 记账接入预留 | 在导航页或设置中看到「Lumo 记账」扩展入口，了解未来只读同步能力，但 V1 不传输账目数据 |

---

## 3. 产品范围与优先级

### 3.1 阶段划分

| 阶段 | 目标 | 说明 |
| --- | --- | --- |
| **V0 基线（当前）** | 项目骨架、技术栈落地、设计令牌、Playwright 截图基线、热更新、README | 不写业务功能；先解决「改了看不见、改完没判据」 |
| **V1** | 导航页 + 六个业务页面 + 站内通知 + 回收站 + 数据库备份；Lumo 记账扩展入口占位 | 不设完成日期；V0 验收后启动；Web Push 为可选增强，邮件不纳入 V1 |
| **V1.1** | 日历视图、任务模板、命令面板、批量操作、CSV 导出完善、**Agent 模板整理与批量导入** | 通过 GitHub Issue backlog 排期 |
| **V2** | 多用户隔离、2FA、全文搜索、PWA 离线、可选 AI 标签、**Lumo 记账只读同步** | 公网访问启用前必须完成安全加固 |

**范围冻结规则**：V1 开发中新增想法一律进 V1.1 backlog，不插入当前迭代；每轮视觉改动只涉及一个页面。

### 3.2 核心功能列表及优先级

| 优先级 | 功能 | 阶段 | 说明 |
| --- | --- | --- | --- |
| P0 | 项目骨架与 Docker 部署 | V0 | 单容器、`/data` 卷、健康检查 |
| P0 | 设计令牌与 Playwright 基线 | V0 | 30 张截图；无基线图不合并 |
| P0 | 首次密码设置与登录 | V1 | argon2id + httpOnly Cookie |
| P0 | Today 聚合面板 | V1 | 每区 3 条 + 展开 |
| P0 | 待办与提醒 | V1 | 无限层级子任务、重复、月末夹取、撤销 |
| P0 | 订阅与会员管理 | V1 | 整数分、年化摊销、续费提醒 |
| P0 | 可视化文件柜 | V1 | 上传/文件夹/标签/预览/搜索/隐私 |
| P0 | 回收站与软删除 | V1 | 30 天保留，可恢复 |
| P0 | 站内通知 | V1 | 必需；通知开关、默认时间及状态在设置页管理 |
| P0 | 导航页 | V1 | 参考 Sunpanel：顶栏、搜索、分组图标卡片、时钟/系统状态；入口在 Today 顶部与「我的」抽屉 |
| P1 | 设置页与「我的」抽屉 | V1 | 主题、提醒、隐私、数据、系统信息 |
| P1 | Lumo 记账接入入口（预留） | V1 | 仅扩展入口与数据契约占位，不传输数据 |
| P1 | Agent 接入与模板批量导入 | V1.1 | 可配置模板、AI 整理预览、用户确认后批量导入 |
| P2 | Lumo 记账只读同步 | V2 | 基于预留契约实现，不混入资产与记账统计 |
| P1 | 备份与恢复演练 | V1 | 数据库备份；NAS 文件备份；交付前必须演练 |
| P2 | Web Push | V1.1 候选 | 非 V1 必需；NAS 支持 HTTPS；需要时通过设置启用 |
| P2 | 邮件提醒 | 暂不排期 | 不纳入 V1；出现明确需求后再评估 SMTP 和收件地址配置 |
| P2 | 日历视图 | V1.1 | V1 仅保留入口占位 |
| P2 | 任务模板与批量操作 | V1.1 | — |
| P2 | 命令面板 `Cmd+K` | V1.1 | — |
| P2 | PWA 离线 | V2 | — |
| P2 | 多用户与 2FA | V2 | 公网访问前必须完成 |

---

## 4. 功能详细描述（含用户流程与交互要点）

### 4.1 Today 聚合面板

**用户流程**

1. 用户打开应用 → 完成登录（首次需设置密码）→ 进入 Today。
2. 服务端按用户时区 `TZ` 计算「今日」，一次性返回五区数据；`due_date` 按该时区解释。
3. 用户可直接在顶部输入框回车创建任务；点击「展开」补日期、优先级、提醒。
4. 用户勾选任务完成 → 出现 8 秒撤销条 → 可点撤销恢复。
5. 用户点击「已续费」→ 订阅下次日期推进 → 同样可撤销。
6. 用户点击「查看全部」→ 进入对应模块页。

**交互要点**

- 五个区：日期与快速添加、待办、续费、最近文件、统计条。
- 每区默认 **3 条**；超出显示「查看全部（N）」。
- 逾期项使用 `danger` 语义色；私密项显示占位名称。
- 空区显示统一 `EmptyState`：图标 + 文案 + 主行动按钮。
- 各分区数据统一由 `GET /api/today` 返回，避免多次请求。
- 桌面端两列，移动端单列；日历入口占位放在顶部日期区右侧。

### 4.2 待办与提醒

**用户流程**

1. 从 Today 输入框或任务页新建任务 → 标题必填 → 可选择清单、优先级、日期、提醒偏移、重复规则、标签、隐私级别。
2. 子任务可无限层级嵌套，每层独立勾选；父任务勾选完成时，未完成子任务及后代按同一事务归档，归档不等同完成。恢复时是否恢复全部原状态须按完成快照处理。
3. 到设定时间 → 调度器按任务提醒规则发送通知。
4. 用户勾选完成 → 若为重复任务则生成下一实例（月末夹取）→ 写入完成历史、实例关系及撤销快照 → 显示撤销条。
5. 用户点撤销 → 8 秒内服务端事务恢复原任务及被归档子任务，并撤销该次生成的新实例；若后续实例已被用户修改，则拒绝撤销并提示，避免覆盖修改。
6. 用户删除任务 → 写入 `deleted_at` → 进入回收站 → 30 天后物理清除。

**字段**

`id`、`series_id`、`occurrence_key`、`title`、`notes`、`list_id`、`status`、`priority`、`due_date`、`due_time`、`reminder_offset_minutes`、`recurrence_rule`、`parent_id`（自关联，支持无限层级）、`sort_order`、`sensitivity`、`deleted_at`、`completed_at`、`created_at`、`updated_at`。完成记录需保存原任务状态快照、生成的后续实例 ID 和撤销截止时间，以支持 8 秒撤销。

**规则**

| 规则 | 说明 |
| --- | --- |
| 重复 | `FREQ=DAILY\|WEEKLY\|MONTHLY\|YEARLY`、`INTERVAL=n`、`BYDAY=MO,WE,FR` |
| 月末夹取 | 1 月 31 日 + 1 个月 = 2 月 28/29 日，不允许溢出到 3 月 |
| 撤销完成 | 独立端点 + 服务端事务，8 秒窗口 |
| 子任务 | 无限层级；父项完成时未完成后代归档，不标记为已完成；撤销时按快照恢复 |
| 重复任务子项 | 生成下一实例时复制未删除的子任务树，状态重置为 todo；保留各子任务相对父任务的日期偏移 |
| 顺延 | 「顺延到明天」只改 `due_date`，不改提醒偏移 |
| 排序 | 手动拖拽优先；自动排序为优先级 → 截止时间 → 创建时间 |
| 软删除 | `deleted_at` 非空即不参与任何查询 |

**清单与标签**

- 清单有名称、颜色、排序；删除清单时任务移入收件箱，不级联删除。
- 标签为任务与文件共用，多对多；删除标签只移除关联。

### 4.3 订阅与会员管理

**用户流程**

1. 用户进入订阅页 → 新建订阅 → 填写名称、分类、金额、币种、周期、下次续费日、额度、隐私级别；金额按币种最小货币单位转换为整数存储。
2. 列表按续费日排序，显示年化成本、月均摊销、剩余天数。
3. 续费前 N 天（默认 3 天）产生提醒。
4. 用户点击「已续费」→ 周期推进 → 显示撤销条。
5. 用户标记暂停/取消 → 不再参与提醒与汇总，但记录保留。

**字段与计算**

- 字段：`id`、`name`、`category`、`amount_minor`、`currency`、`billing_cycle`、`next_renewal_date`、`auto_renew`、`quota`（纯文本）、`status`、`remind_days_before`、`account`、`notes`、`sensitivity`、`deleted_at`、`last_renewed_at`。金额按币种最小货币单位以整数存储；显示位数由币种确定。
- V1 支持 CNY、USD；其他币种暂不接受。年化成本：`monthly×12`、`quarterly×4`、`semiannual×2`、`yearly×1`、`one_time×0`。
- 月均摊销 = 年化成本 ÷ 12。
- 金额以**整数最小货币单位**存储，展示层按币种格式化；不做实时汇率换算，按币种分别汇总。输入采用十进制字符串解析，禁止二进制浮点直接换算；超出币种最小单位精度时拒绝输入，不自动舍入。
- 日期推进同样执行月末夹取。

### 4.4 可视化文件柜

**用户流程**

1. 用户拖拽文件到上传区 → 服务端校验允许的扩展名、声明 MIME 与文件内容，计算 sha256 并落盘 → 返回元数据。
2. 若 sha256 与已有文件相同 → **前端提示「可能重复」**，由用户决定是否保留。
3. 用户新建文件夹、移动文件、打标签、改描述、收藏。
4. 用户按文件夹/标签/关键词筛选，网格或列表视图浏览；图片、PDF、文本可在线预览。
5. 私密文件在 Today 显示占位，在网格中默认隐藏名称，点击后本页展开。
6. 用户删除文件 → 软删除 → 回收站恢复或 30 天后清除。

**字段**

`id`、`folder_id`、`original_name`、`stored_name`、`mime_type`、`size_bytes`、`sha256`、`thumb_path`、`description`、`is_favorite`、`sensitivity`、`deleted_at`、`created_at`、`updated_at`。

**快捷入口**：收藏、最近、回收站。不提供「按类型」「大文件」视图（V1 范围冻结）。

**约束**

- 原始文件 `/data/files/<uuid>`，缩略图 `/data/thumbs/<uuid>.jpg`。
- 下载通过鉴权 API 流式返回，`Content-Disposition` 使用原始文件名。
- 单文件上限为 200 MB；应用不另设总容量配额，磁盘可用空间低于 15% 时告警，低于 5% 时拒绝新上传。设置上传超时和并发限制。HTML、SVG 等主动内容不得以内嵌方式执行。
- V1 允许上传任意文件作为附件下载；仅 JPEG、PNG、WebP 图片、PDF、纯文本和 Markdown 提供在线预览；其他格式仅下载，不内嵌执行。
- 不扫描 `D:\lum` 或任何外部知识库目录。
- 不做 AI 分类、OCR、全文索引、版本管理、分享链接。

### 4.5 提醒引擎

**触发规则**

| 类型 | 条件 | 默认时间 |
| --- | --- | --- |
| 任务提醒 | `due_date + due_time - offset <= now` 且任务为 todo；无 `due_time` 时按用户配置的本地提醒时刻计算，默认 09:00 | 每 5 分钟轮询 |
| 逾期摘要 | 存在 `due_date < 今天` 的 todo | 每天 09:00 |
| 订阅续费 | `next_renewal_date - 今天 <= remind_days_before` 且 active | 每天 09:00，站内通知 |
| 回收站清理 | `deleted_at` 超过 30 天 | 每天 04:00 |

**送达渠道**

1. 站内提醒：应用打开时每 60 秒调用 `GET /api/notifications` 拉取未读并显示铃铛红点；打开页面期间通知可见，关闭页面不保证送达。
2. Web Push：V1 不要求；后续若启用则请求权限后保存 subscription，未授权时继续使用站内通知。
3. 邮件：不纳入 V1；后续若排期，需配置 SMTP 和接收邮箱。
4. 去重：每个提醒事件按 occurrence 与送达渠道生成稳定的 `event_key`，以 `(user_id, event_key)` 唯一索引保证幂等；站内通知失败重试更新同一事件记录，不重复创建通知。
5. 隐私脱敏：私密项在邮件/Push 中只写「有 1 条提醒，请打开查看」。
6. 失败处理：Push 410 删除订阅；邮件失败记录脱敏错误；失败事件最多重试一次并持久化尝试次数和下次重试时间；渠道未配置或不可用时在系统状态中可见，不静默显示为成功。

### 4.6 设置与「我的」抽屉

- **设置页**：个人资料（显示名、改密）、外观（浅色/深色/跟随系统，默认跟随系统；不做主题色自定义）、站内提醒开关与默认偏移/天数/无时间任务默认提醒时刻、隐私默认级别、文件上限与缩略图开关、数据导出与备份、系统信息。Web Push 为可选配置入口；V1 不提供邮件渠道。
- **「我的」抽屉**：设置、回收站、产品名与版本、边界声明（与 Lumo / 旧 Lumen 无关）。
- **反馈方式**：普通错误用 Toast，表单错误就地显示；删除不弹确认框，靠回收站兜底。
- **空状态**：统一「图标 + 文案 + 主行动按钮」。

### 4.7 回收站

- 任务、订阅、文件、文件夹删除均写 `deleted_at`。
- 回收站按类型筛选，支持恢复与立即清理。
- 30 天后自动物理清除；清理前记录类型、ID、时间日志。
- 文件夹仅在为空时允许删除；非空时提示先移动或删除其中内容，避免一次误操作递归移除整棵目录。
- 删除文件时不立即删文件本体，物理清除时才移除 `/data/files` 与 `/data/thumbs` 中对应文件。

### 4.8 数据与备份

- 设置页支持导出全部数据 JSON、导出任务/订阅 CSV、触发立即备份。
- 每日 03:00 用 SQLite `backup` API 生成 `/data/backups/lumen-YYYY-MM-DD.db`，采用原子完成后再轮换，保留最近 7 份；同日立即备份使用独立时间戳文件名。
- **仅备份数据库**；上传文件依赖飞牛 NAS 自身备份计划，README 明确说明。
- NAS 每日 03:30 备份 `/data/files` 与 `/data/thumbs`，与 03:00 数据库备份配套；整体恢复点目标为最近一次日备份，RPO 不超过 24 小时。恢复后清理数据库无记录的孤儿文件，并校验所有文件记录均有对应实体文件。
- 交付前必须完成一次「数据库备份 + NAS 文件备份 → 停服 → 恢复 → 数据校验」演练；恢复步骤和孤儿文件处理写入 README。

### 4.9 导航页（参考 Sunpanel）

**参考依据**：`192.168.1.4:3002` 直接访问返回 404；本设计依据本地保存的 `_sp_v1_app.js`、`_sp_v1_userconfig.json` 与导航页截图。可确认的参考特征包括：顶部 Logo/标题与时钟、搜索框与搜索引擎快捷按钮、按分组排列的圆角图标卡片、分组标题带竖线标记、壁纸背景与模糊/遮罩配置、系统状态组件、卡片标题/描述可隐藏、图标样式与分组管理、配置导入导出。

**用户流程**

1. 用户从 Today 顶部导航入口或「我的」抽屉进入导航页。
2. 页面展示顶栏（Logo、页面名、当前时间、系统状态）、Hero 标题与搜索框。
3. 用户在搜索框输入关键词，实时过滤当前分组内的卡片；也可点击搜索引擎快捷按钮跳转外部搜索。
4. 用户按分组浏览卡片，点击卡片在新标签页打开对应服务；若卡片配置了内网地址，可自动选择可达地址。
5. 用户点击「管理」进入编辑模式：新增/编辑/删除分组与卡片、拖拽排序、设置图标/名称/描述/地址/隐私级别。
6. 用户点击「Agent 导入」进入 §4.10 流程，把整理后的结果批量写入本页或其他模块。

**交互要点**

- 布局沿用参考页的「顶栏 → Hero/搜索 → 分组卡片区 → 状态区」结构；配色仍使用 Daydeck 品牌令牌，不直接复制 Sunpanel 壁纸与配色。
- 卡片为圆角方块图标 + 标题 + 可选描述；分组标题左侧使用品牌色竖线标记。
- 桌面端多列网格，移动端单列或两列；搜索框在移动端固定在卡片区上方。
- 卡片地址仅允许 `http/https`，禁止 `javascript:` 等主动内容；外链默认 `rel="noopener noreferrer"` 新标签打开。
- 导航页数据属于用户隐私；私密分组在未展开时只显示占位标题。
- V1 不实现 Sunpanel 的容器状态控制、账号切换、授权平台与配置导入导出，仅借鉴布局与交互。

### 4.10 Agent 接入与模板整理批量导入

**定位**：受控的 AI 辅助入口。用户选择一批文件和一份模板，由 AI 按模板输出结构化结果；用户预览并确认后才批量导入。AI 不直接改写文件柜原始文件，也不自动写入任务/订阅/导航页。

**可配置模板**

- 模板以 JSON Schema 定义，存储在 `agent_templates` 表，并支持从文件导入/导出。
- 模板字段至少包含：`id`、`name`、`description`、`target_module`（`tasks` / `subscriptions` / `files` / `nav_links`）、`fields[]`（字段名、类型、是否必填、映射规则）、`system_prompt`、`created_at`、`updated_at`。
- V1.1 内置三个起始模板：`文件归档`（目标 files）、`订阅摘录`（目标 subscriptions）、`服务导航`（目标 nav_links）；用户可复制后修改。
- AI 提供方通过环境变量配置（endpoint、model、api_key），不在模板中写死密钥；未配置时页面显示「未启用」并禁用执行按钮。

**用户流程**

1. 用户进入 Agent 页 → 新建或选择模板 → 查看模板说明与目标模块。
2. 用户从文件柜勾选一批文件（或多个文件拖拽到 Agent 区）→ 点击「开始整理」。
3. 服务端创建 `agent_job`，把文件文本片段与模板提示词发送给已配置 AI；返回结构化候选结果。
4. 页面展示候选结果表格：每行显示目标字段、解析值、置信度与来源文件；用户可逐行修改、删除或补充。
5. 用户点击「批量导入」→ 服务端按目标模块逐条校验并写入；任意一条失败时记录原因并继续其余条目。
6. 导入完成后展示汇总：成功数、失败数、跳过的重复项、可撤销入口；失败项可导出 CSV 供人工修正。

**交互要点**

- 必须显示「AI 生成，需人工确认」标识；未经用户确认不得写入业务表。
- 批量导入走后台任务并显示进度；单次作业上限 50 个文件，超限提示分批。
- 私密文件参与整理前需要用户显式勾选；提示词与日志中不写入文件内容原文，只传文件 ID 与脱敏摘要。
- 导入结果重复检测复用目标模块规则：文件用 sha256，订阅用名称+周期，导航用 URL。
- 模板变更需版本记录；已运行作业保存所用模板版本，便于追溯。

### 4.11 Lumo 记账接入预留（可扩展入口）

**定位**：V1 只提供入口与契约，不做数据同步、不显示账目明细、不把订阅金额计入资产负债。

**用户流程**

1. 用户在导航页或「我的」抽屉看到「Lumo 记账」卡片，状态标记为「接口预留」。
2. 点击卡片进入说明页：展示未来能力（只读同步分类、账户、周期账单摘要）、当前不可用原因与启用条件。
3. V2 实现后，用户可在设置中提供 Lumo 导出的 JSON/CSV 或本地文件路径；系统按契约只读解析并展示摘要，不写回 Lumo。

**扩展契约（V1 预留）**

- `integrations` 表记录 `provider = 'lumo'`、`status = 'reserved'`、`config_json`、`last_sync_at`。
- 数据契约字段：`account_id`、`category_id`、`amount_minor`、`currency`、`occurred_at`、`note`、`is_recurring`；仅用于未来摘要展示。
- V1 不申请 Lumo 数据库写权限，不读取 `D:\linshi\traecost` 工程目录；未来接入由用户主动提供导出文件或授权本地路径。
- 接入启用前需完成权限说明与数据最小化评审；任何账目数据不得进入 Today 统计条或订阅年化汇总。

---

## 5. UI 设计规范

### 5.1 界面目标与风格

- **目标**：一屏总览、低摩擦记录、所有视觉改动有基线可对照。
- **风格**：工具型克制——大留白、细边框、低饱和色、信息优先。
- 不采用营销页动效、WebGL 背景、液态玻璃内容卡。

### 5.2 设计令牌

| 类别 | 规范 |
| --- | --- |
| 品牌色 | `#4C7DF0` |
| 中性底 | 浅色 `#F4F6FB`，深色 `#0F1319` |
| 语义色 | 逾期/危险 `#E87461`（色弱 `#D55E00`）；成功/完成 `#2E9E6B`（色弱 `#0072B2`） |
| 字号 | `display 28 / page 22 / title 17 / body 14 / caption 11` px；fontScale 上限 1.35 |
| 圆角 | `cell 12 / field 14 / chip 18 / row 22 / card 24 / hero 26 / sheet 28 / panel 36` px |
| 卡片 | 实心底 + 1px 语义边框 + 24px 圆角；玻璃/模糊只用于控件层 |
| 字体 | 系统字体；金额与日期使用 `tabular-nums` 等宽数字；不引入 Web 字体 |
| 主题 | 浅色 / 深色 / 跟随系统（默认）；V1 不允许自定义主题色 |
| 动效 | 四档降级 Off / Lite / Standard / Full；一屏最多一个主动效 |

令牌集中定义在 `web/src/styles/tokens.css`；shadcn/ui 主题变量由该文件注入；禁止在业务组件中硬编码颜色与像素值。

### 5.3 布局与导航

- 移动端：**底部 4 Tab**（Today / 任务 / 订阅 / 文件柜）+ **「我的」抽屉**（设置、回收站、导航页、Lumo 接入说明）；导航页另在 Today 顶部提供入口，不占用底部 Tab。
- 导航页布局参考 Sunpanel：顶栏（Logo/标题/时钟/系统状态）→ Hero 标题与搜索框（含搜索引擎快捷按钮）→ 分组图标卡片区 → 页脚状态区；分组标题左侧用品牌色竖线标记，卡片为圆角方块图标 + 标题 + 可选描述。
- 日历仅在 Today 顶部留入口占位，不做独立 Tab。
- Today 每区 3 条 + 展开；桌面两列、移动单列。
- 文件柜左侧文件夹树/标签/收藏/回收站，右侧网格与列表切换。
- 支持 CSS 视口宽度 320px 及以上；触摸目标 ≥40px；额外检查 320 CSS px 视口无横向溢出。截图基线仍采用 360px 起的既定断点。

### 5.4 交互动效与反馈

- 快速添加：回车即存；展开表单补低优先字段。
- 完成/续费：8 秒撤销条；撤销走服务端事务。
- 拖拽：任务排序用 dnd-kit；文件上传用 react-dropzone。
- 私密项：隐藏名称保留占位，点击后本页展开。
- 空状态：图标 + 文案 + 主按钮。
- 反馈：Toast + 内联错误，不做删除确认弹窗。
- 命令面板 `Cmd+K` 留到 V1.1。

### 5.5 视觉基线与纪律

- Playwright 生成 **30 张基线**：3 断点（360×800、768×1024、1280×800）× 2 主题 × 5 页面（Today、任务、订阅、文件柜、导航页）。测试固定示例数据、时区、浏览器/Playwright 版本；截图前等待字体与图片加载并关闭非必要动效；差异阈值和基线更新流程在 V0 中定义。Agent 导入流程以交互测试覆盖，不增加静态基线页。
- `docs/design/tokens.md` 记录令牌表与取舍理由；`docs/design/screenshots/` 纳入 git，**不得 gitignore**。
- **硬门槛**：UI PR 必须附更新后的基线截图，否则拒绝合并。
- 反馈写法必须是「页面 + 元素 + 期望令牌/行为」，禁止只写「不好看」「再做一版」。
- 每轮视觉改动只涉及一个页面。

---

## 6. 技术方案与架构

### 6.1 技术栈

| 层 | 选型 |
| --- | --- |
| 运行时 | Node.js 24 LTS（锁定当前维护期内的补丁版本） |
| 后端 | Fastify 5 + TypeScript |
| 数据库 | SQLite + better-sqlite3，直接 SQL + repository 层，Zod 校验 |
| 前端 | React 19 + TypeScript + Vite |
| UI | shadcn/ui + Tailwind CSS 4 + **Base UI** 原语 + lucide-react |
| 配套库 | `@tanstack/react-table`、`dnd-kit`、`react-dropzone`、`date-fns`、`sonner` |
| 导航页 | `nav_groups` / `nav_links` 表 + 可达性检测（内网地址优先） |
| Agent 接入 | Zod 模板 Schema + 后台作业队列 + 可配置 AI provider adapter |
| 扩展集成 | `integrations` 表 + Lumo 只读契约适配器（V1 仅预留） |
| 上传/缩略图 | multer + sharp |
| 定时任务 | node-cron（进程内） |
| 通知 | web-push（VAPID）+ nodemailer |
| 密码 | argon2id |
| 包管理 | **pnpm + 严格锁文件** |
| 视觉回归 | **Playwright** |
| 部署 | 多阶段 Dockerfile + docker-compose.yml |

> 开发态使用宿主机 `pnpm dev`；Docker 用于生产部署。Node.js 运行时与 Fastify 主版本在 V0 锁定依赖时再次核对官方维护状态，补丁版本写入锁文件。

### 6.2 部署架构

```text
[手机 / PC 浏览器]  ← 仅局域网
        ▼
[飞牛 fnOS Docker：单容器]
  ├─ Fastify API + 静态前端
  ├─ cron 提醒调度器
  └─ 本地文件读写
        ▼
 ./data
  ├─ lumen.db      数据库
  ├─ files/        原始上传文件
  ├─ thumbs/       缩略图
  └─ backups/      数据库备份
```

约束：容器只暴露一个 HTTP 端口（默认 3000），由飞牛 NAS 的 HTTPS 反向代理提供安全入口；所有持久化数据必须在 `/data`；上传文件不放入静态目录，只能通过鉴权 API 返回；公网访问不在 V1 范围内。Web Push 仅在安全上下文可用，但不属于 V1 必需渠道。

### 6.3 环境变量

`SESSION_SECRET`（必填）、`TZ`（默认 Asia/Shanghai，作为单用户时区）、`APP_URL`、可选 `VAPID_*`、`REMINDER_CRON`（默认 `*/5 * * * *`）、`LOG_LEVEL`。生产 Cookie 在 HTTPS 下设置 `Secure`。VAPID 密钥由 `scripts/vapid-keys.mjs` 生成。

Agent 相关可选变量：`AI_ENDPOINT`、`AI_MODEL`、`AI_API_KEY`、`AI_TIMEOUT_MS`、`AI_MAX_FILES_PER_JOB`（默认 50）。未配置 `AI_ENDPOINT` 或 `AI_API_KEY` 时 Agent 页面显示未启用，不提供执行入口。密钥只保存在服务端环境变量，不进入前端、模板或日志。

---

## 7. 非功能性需求

### 7.1 性能

- 1,000 条任务 + 1,000 个文件规模下，列表与 Today 接口 P95 < 300 ms。
- 宿主机 `pnpm dev` 下 UI 改动 2 秒内可见。
- 缩略图最长边 ≤1600 px；生成失败回退通用图标。
- 首屏 JS ≤500 KB gzip（文件柜页面按需加载）。P95 测试环境、负载和缓存条件在 V0 记录并固定。
- 动效在低档设备按 Lite / Off 降级，不阻塞交互。

### 7.2 安全与隐私

- argon2id 密码哈希；首次启动强制设置密码；未设置时不开放业务 API。
- httpOnly + SameSite=Lax Cookie；生产 HTTPS 下设置 `Secure`；写操作校验 CSRF Token。会话空闲 12 小时失效，最长有效期 7 天；重新登录后更新有效期。
- 登录限流：同一 IP 10 次/分钟后拒绝。
- 上传文件扩展名、声明 MIME 与内容校验；文件名不参与落盘路径；主动内容不得以内嵌方式执行；上传大小、超时、并发与磁盘保护按 §4.4 实施。
- 隐私两级 `normal/private`；私密项在 Today、网格、邮件、Push 中脱敏。
- `notification_log` 只存脱敏标题和脱敏错误，不保存通知正文或原始私密信息。
- 工程 MIT；CI 扫描生产依赖许可证，并维护复制组件和手动引入代码的来源/许可证清单；`NOASSERTION` 与不兼容许可须人工复核后才能进入生产。
- 公网部署不在 V1；若未来启用，必须先完成 2FA、HTTPS、登录加固。

### 7.3 兼容性与适配

- 验收矩阵：桌面 Chrome、桌面 Safari、Android Chrome、iOS Safari 的核心流程均通过；Firefox 暂不纳入。
- 支持 CSS 视口宽度 320px 及以上；触摸目标 ≥40px；320 CSS px 视口无横向溢出。截图基线仍采用 360px 起的既定断点。
- 最低无障碍要求包括触摸目标、文字对比度、可见焦点、表单标签与 `prefers-reduced-motion`；V1 不做完整读屏验收，具体对比度阈值在 V0 设计规范中确定。
- 界面语言：简体中文。
- PWA 离线留到 V2。

### 7.4 可靠性与备份

- SQLite WAL 模式；每日 03:00 数据库备份，保留 7 份。
- 迁移脚本编号、幂等（防同版本重复安装建表冲突）。表达式去重条件使用 SQLite 唯一表达式索引，不写入表级 `UNIQUE` 约束。
- 调度器单轮异常只记日志，不影响下一轮；提醒失败下一轮重试一次。
- 回收站物理删除前记录日志。
- 交付前必须完成备份恢复演练。

### 7.5 可维护性

- 后端按 `auth / tasks / subscriptions / files / recycle / notifications / settings` 分模块。
- 前端按 `app / features / components/ui / styles/tokens.css` 组织。
- 数据库迁移使用编号 SQL 文件。
- README 必须含启动命令、环境变量、备份恢复、热更新、设计基线位置、与 Lumo / 旧 Lumen 的边界声明。
- 代码托管：本地 git + GitHub 私有库；AI 可直接提交，用户评审验收；无第二 review 人。
- V1.1 backlog 用 GitHub Issue + 标签记录。

### 7.6 Agent 与扩展集成约束

- Agent 作业必须展示「AI 生成，需人工确认」；未经确认不得写入业务表；写入按目标模块逐条校验，失败项记录原因并继续。
- AI 请求只传文件 ID 与脱敏摘要；不把原始私密文件内容写入提示词、作业日志或错误详情。
- 模板执行前进行 Schema 校验与字段映射检查；未知目标模块拒绝导入。
- 单作业最多 50 个文件；超时、限流与失败重试策略在 V1.1 实现时定义；后台作业状态可查询。
- 导航页链接只允许 http/https；禁止 javascript: 与 data: 等主动内容；外链使用新标签页与 `noopener noreferrer`。
- Lumo 扩展入口在 V1 为纯占位，不读取任何账本文件或工程目录；V2 接入需用户主动提供导出数据并做最小化校验。

---

## 8. 开发计划与协作

| 阶段 | 内容 | 完成标志 |
| --- | --- | --- |
| V0 | 骨架、pnpm 锁文件、Docker 双配置、shadcn/ui 初始化、令牌、30 张 Playwright 基线、README | `pnpm dev` 2 秒可见；基线纳入 git；硬门槛生效 |
| V1 | 登录、Today、任务、订阅、文件柜、**导航页**、回收站、站内通知、备份、Lumo 扩展入口占位 | §9 V1 验收项通过 |
| V1.1 | 日历、任务模板、命令面板、批量操作、CSV 完善、**Agent 模板整理与批量导入** | GitHub Issue 标记完成；Agent 流程交互测试通过 |
| V2 | 多用户、2FA、全文搜索、PWA、可选 AI 标签、**Lumo 记账只读同步** | 公网启用前安全评审通过 |

协作方式：作者本人 + AI；AI 可直接改代码并提交；作者负责评审与验收；每周投入 10–20 小时；不设硬性截止日期。

---

## 9. 验收标准

### V0 验收

1. **基础部署**：飞牛 fnOS 上 `docker compose up -d` 后服务健康；删除容器重建后 `/data` 中数据仍在。V0 不要求业务登录流程。
2. **开发与视觉基线**：`pnpm dev` 下 CSS 改动 2 秒内可见；30 张 Playwright 基线被 git 跟踪；测试 fixture、时区、浏览器版本和截图差异阈值固定；无基线的 UI PR 被拒绝。
3. **技术基线**：运行时和框架版本处于官方维护期；迁移、健康检查和 Docker 持久化配置可重复执行。

### V1 验收

1. **登录与安全**：首次设置密码后登录；未登录访问业务 API 返回 401；Cookie、CSRF、会话失效及上传防护满足 §7.2。
2. **Today**：首屏展示日期、快速添加、待办摘要和续费摘要；最近文件与统计可滚动查看。各列表每区最多 3 条并可展开；私密项显示占位。
3. **待办闭环**：回车创建任务；无限层级子任务可操作；重复任务月末夹取正确（1/31 月付 → 2/28 或 2/29）；完成和撤销按任务快照规则执行，无意外重复实例。
4. **订阅**：整数最小货币单位存储与展示一致；年化/月均摊销正确；续费前 3 天提醒；「已续费」推进日期并可撤销。
5. **文件柜**：拖拽上传多文件；sha256 重复仅前端提示；移动、标签、搜索、明确支持类型的预览和原名下载正常；私密文件默认隐藏名称。
6. **提醒**：仅对已确认并配置的 V1 渠道验收；`event_key` 保证重复调度幂等；私密项在外部通知中脱敏；未配置渠道有可见状态。
7. **回收站**：软删除后可恢复；30 天过期项清理并有脱敏日志；非空文件夹不能删除，空文件夹可恢复或清理。
8. **备份演练**：数据库备份恢复后校验一致；按 NAS 备份计划恢复文件并验证文件记录与实体文件一致。
9. **许可**：仓库含 MIT LICENSE；生产依赖及复制进仓库的组件均有许可证和来源记录，不引入 GPL 源码或不兼容许可。
10. **兼容性**：桌面 Chrome、桌面 Safari、Android Chrome、iOS Safari 下核心流程可用；320 CSS px 窄屏无横向溢出，触摸目标 ≥40px。
11. **导航页**：页面呈现顶栏/时钟、Hero 搜索区、按分组排列的图标卡片；搜索可实时过滤；卡片使用 http/https 新标签打开；分组与卡片可新增、编辑、删除和排序；导航页纳入 30 张基线。
12. **Lumo 入口**：导航页或「我的」抽屉中可见「Lumo 记账 / 接口预留」入口；点击后展示说明页；V1 不读取任何账本数据，也不产生账目写入。

### V1.1 验收（新增功能）

1. **Agent 模板**：可新建/编辑/导出模板；模板字段包含目标模块、字段定义与提示词；未配置 AI 时显示未启用且不可执行。
2. **Agent 流程**：选择文件与模板 → 生成候选结果 → 预览并编辑 → 确认批量导入 → 显示成功/失败汇总；未经确认不写入业务表。
3. **Agent 安全**：AI 请求与日志只含脱敏信息；私密文件需显式勾选；单作业文件数超限被拒绝。
4. **批量导入**：目标模块校验生效；重复项按 sha256 / 名称+周期 / URL 规则处理；失败项可导出 CSV。

---

## 10. 交付物

1. `docker-compose.yml` — 生产单服务定义。
2. `Dockerfile` — 多阶段构建。
3. `README.md` — 部署、环境变量、备份恢复、热更新、设计基线、边界声明。
4. `server/` — Fastify API、SQLite 迁移、cron 调度器。
5. `web/` — React 前端、shadcn/ui 组件、令牌文件。
6. `docs/design/tokens.md` 与 `docs/design/screenshots/` — 令牌说明与 30 张基线。
7. Playwright 配置与截图测试脚本。
8. `scripts/vapid-keys.mjs` — Web Push 密钥生成。
9. `LICENSE` — MIT。
10. `prd.md` — 本文档；`ui-library-research.md` — UI 库调研结果。
11. `preview.html` — HTML 产品预览，演示导航页布局/交互、Agent 模板整理批量导入流程、Lumo 记账扩展入口。
12. `docs/agent/templates/` — V1.1 内置模板定义与示例（文件归档、订阅摘录、服务导航）。

---

## 11. 后续阶段待确认事项

| 编号 | 问题 | 当前默认 | 需要确认的时机 |
| --- | --- | --- | --- |
| O1 | V1 具体排期与里程碑 | 不设日期，每周 10–20 小时 | V0 验收后 |
| O2 | 日历视图的实现方式（月历 / 列表 / 周视图） | V1.1 再做，仅入口占位 | V1.1 规划时 |
| O3 | 回收站保留期是否需要调整 | 30 天 | V1 测试期 |
| O4 | 数据库备份保留份数 | 7 份 | 上线前 |
| O5 | 未来公网访问与多用户策略 | V2 再评估；V1 仅局域网 | 需要外网访问时 |
| O6 | PWA 离线范围（缓存哪些页面与数据） | V2 再做 | V2 规划时 |
| O7 | 文件分享链接是否要做 | 不排期 | 出现明确需求时 |
| O8 | 无限层级子任务的折叠/展开默认策略 | 默认展开两层 | V1 UX 细化时 |
| O9 | Web Push 的启用时机 | V1 不要求；站内通知为 V1 必需，NAS HTTPS 可用 | 有浏览器关闭提醒需求时 |
| O10 | Sunpanel 线上页面真实入口 | `192.168.1.4:3002` 根路径返回 404；本版以本地前端包、用户配置与截图为准 | 能提供可访问 URL 后复核细节 |
| O11 | AI 提供方与模型 | 通过 `AI_ENDPOINT` / `AI_MODEL` / `AI_API_KEY` 配置，未配置时禁用 | V1.1 实现前 |
| O12 | Agent 模板是否需要用户市场/社区分享 | V1.1 仅本地模板导入导出，不做分享 | 出现明确需求时 |
| O13 | Lumo 记账接入方式 | V2 优先支持用户导出的 JSON/CSV 只读解析，不直连工程目录 | V2 规划时 |
| O14 | 导航页卡片数据来源 | V1 手工录入；不自动扫描 NAS 服务 | V1.1 评估自动发现时 |

> V1 的已确认决策均已写入正文。上表保留排期与 V1.1/V2 范围的后续问题，不阻塞 V0 或 V1 已确认范围。

---

## 12. 附录 A：数据模型（SQLite）

```text
users                 V1 单用户；多用户启用前需完成所有数据表的租户隔离迁移
  id, username, password_hash, display_name, created_at

lists
  id, name, color, sort_order, created_at

tags
  id, name, color, created_at

tasks
  id, user_id, series_id, occurrence_key, list_id, title, notes, status, priority,
  due_date（用户时区本地日期）, due_time（用户时区本地时间）, reminder_offset_minutes, recurrence_rule,
  parent_id（自关联，支持无限层级）, sort_order, sensitivity,
  deleted_at, completed_at, created_at, updated_at

task_tags             task_id, tag_id（联合主键）

task_completions      id, task_id, completed_at, previous_state_json,
                      generated_task_id, undo_expires_at

subscriptions
  id, user_id, name, category, amount_minor, currency, billing_cycle,
  next_renewal_date, auto_renew, quota, status, remind_days_before,
  account, notes, sensitivity, deleted_at, last_renewed_at,
  created_at, updated_at

folders
  id, user_id, parent_id, name, sort_order, deleted_at, created_at

files
  id, user_id, folder_id, original_name, stored_name, mime_type,
  size_bytes, sha256, thumb_path, description, is_favorite,
  sensitivity, deleted_at, created_at, updated_at

file_tags             file_id, tag_id（联合主键）

push_subscriptions
  id, user_id, endpoint, p256dh, auth, created_at

notification_log
  id, user_id, event_key（NOT NULL）, type, ref_id, channel, ref_title,
  sent_at, status, error, attempt_count, next_attempt_at, read_at

settings              key, value(JSON), updated_at

nav_groups
  id, user_id, name, slug, color, sort_order, is_private,
  deleted_at, created_at, updated_at

nav_links
  id, user_id, group_id, title, description, icon_type, icon_value,
  url, internal_url, prefer_internal, open_in_new_tab,
  is_private, sort_order, deleted_at, created_at, updated_at

agent_templates
  id, user_id, name, description, target_module, schema_json,
  system_prompt, version, is_builtin, created_at, updated_at

agent_jobs
  id, user_id, template_id, template_version, status,
  input_file_ids_json, result_json, error_json,
  created_at, finished_at

integrations
  id, user_id, provider, status, config_json, last_sync_at,
  created_at, updated_at
```

`notification_log` 的 `(user_id, event_key)` 通过独立唯一索引实现；事件键代表单次提醒 occurrence 与渠道，失败重试更新同一行。日志只存脱敏标题和脱敏错误，不保存通知正文；保留期限在 V1 实现前确定。

```sql
CREATE UNIQUE INDEX idx_notification_log_event
  ON notification_log(user_id, event_key);
```

`created_at`、`updated_at`、`sent_at` 等时间戳统一按 UTC 存储；`due_date` 与 `due_time` 按用户 `TZ` 解释。`lists`、`tags`、`settings` 与关联表在 V1 为单用户数据；V2 多用户上线前必须补齐用户归属、租户约束和隔离迁移，当前模型不代表已具备多用户安全隔离。

索引：`tasks(user_id, status, due_date)`、`tasks(user_id, deleted_at)`、`subscriptions(user_id, status, next_renewal_date)`、`files(user_id, folder_id, deleted_at)`、`notification_log(user_id, sent_at)`。

---

## 13. 附录 B：API 概览

统一前缀 `/api`，JSON 响应；错误格式 `{ error: { code, message } }`。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| POST | `/api/auth/setup` / `/login` / `/logout` | 首次设置、登录、登出 |
| GET | `/api/auth/me` | 当前用户 |
| GET | `/api/today` | 聚合面板（脱敏后） |
| GET / POST | `/api/tasks` | 列表 / 新建 |
| GET / PATCH / DELETE | `/api/tasks/:id` | 详情 / 更新 / 软删除 |
| POST | `/api/tasks/:id/complete` | 完成（含重复推进、月末夹取） |
| POST | `/api/tasks/:id/undo-complete` | 撤销完成（服务端事务） |
| POST | `/api/tasks/:id/reorder` | 排序 |
| GET / POST | `/api/lists`、`/api/tags` | 列表 / 新建 |
| PATCH / DELETE | `/api/lists/:id`、`/api/tags/:id` | 更新 / 删除；清单删除转移任务，标签删除解除关联 |
| GET / POST | `/api/subscriptions` | 列表（含汇总）/ 新建 |
| PATCH / DELETE | `/api/subscriptions/:id` | 更新 / 软删除 |
| POST | `/api/subscriptions/:id/renew` / `/undo-renew` | 续费与撤销 |
| GET / POST | `/api/folders` | 文件夹树 / 新建 |
| PATCH / DELETE | `/api/folders/:id` | 改名或移动 / 软删除；仅空文件夹允许删除 |
| GET / POST | `/api/files` | 文件列表 / 上传 |
| GET / PATCH / DELETE | `/api/files/:id` | 详情 / 元数据 / 软删除 |
| POST | `/api/files/:id/move` | 移动文件夹位置 |
| GET | `/api/files/:id/download` / `/thumbnail` | 下载 / 缩略图 |
| GET | `/api/recycle` | 回收站列表 |
| POST | `/api/recycle/:type/:id/restore` | 恢复 |
| POST | `/api/recycle/purge` | 立即清理 |
| GET / POST / DELETE | `/api/push/subscribe` | VAPID 公钥 / 订阅 / 取消 |
| GET | `/api/notifications` | 拉取未读提醒 |
| POST | `/api/notifications/read` | 标记提醒已读 |
| PATCH | `/api/files/:id/tags` | 更新文件标签关联 |
| GET / PATCH | `/api/settings` | 设置 |
| POST | `/api/data/export` / `/api/data/backup` | 导出 / 备份 |
| GET / POST | `/api/nav/groups` | 导航分组列表 / 新建 |
| PATCH / DELETE | `/api/nav/groups/:id` | 更新 / 软删除分组 |
| GET / POST | `/api/nav/links` | 导航卡片列表 / 新建 |
| PATCH / DELETE | `/api/nav/links/:id` | 更新 / 软删除卡片 |
| POST | `/api/nav/reorder` | 分组与卡片排序 |
| GET / POST | `/api/agent/templates` | 模板列表 / 新建 |
| PATCH / DELETE | `/api/agent/templates/:id` | 更新 / 删除模板 |
| POST | `/api/agent/jobs` | 创建整理作业（异步） |
| GET | `/api/agent/jobs/:id` | 查询作业状态与候选结果 |
| POST | `/api/agent/jobs/:id/import` | 确认后批量导入 |
| GET / PATCH | `/api/integrations` | 集成入口列表 / 更新配置 |
| POST | `/api/integrations/lumo/sync` | V2 预留：Lumo 只读同步 |

分页：`page`（默认 1）、`page_size`（默认 50，上限 200），响应带 `total`。软删除对象通过回收站恢复；`DELETE` 均执行软删除。列表筛选、排序及错误码须与各模块 API 规格同步定义。Agent 作业接口在 V1.1 实现；`/api/integrations/lumo/sync` 在 V1 返回 501，仅作为契约占位。

---

## 14. 变更记录

| 版本 | 日期 | 说明 |
| --- | --- | --- |
| v0.1 | 2026-12-15 | 初稿；确认设备形态、V1 模块、数据策略、访问范围与首页形态 |
| v0.2 | 2026-12-15 | 调研 Lumo、知识库与 UI 库；新增设计系统、命名/许可边界、隐私分级、软删除与撤销 |
| v1.0 | 2026-12-15 | 整合全部项目与 UI 决策；改为 Daydeck；整数分、无限子任务、pnpm/Base UI、Playwright 硬门槛、V0 先行、仅局域网与仅备份数据库；补齐优先级、用户流程、开放问题 |
| v1.1 | 2026-12-15 | 根据评审修订运行时基线、Push 安全上下文、通知幂等、任务撤销快照、数据与 API 映射、V0/V1 验收及待确认决策；未擅自确定渠道优先级、文件夹级联等产品选择 |
| v1.2 | 2026-12-15 | 按用户确认锁定 V1 站内通知、NAS HTTPS、任务子项复制、空文件夹删除、文件预览/容量、CNY/USD、Today 首屏、iOS Safari、备份恢复和会话默认值 |
| v1.3 | 2026-12-15 | 新增导航页（参考 Sunpanel 布局与交互）、Agent 可配置模板与 AI 整理后批量导入、Lumo 记账接入预留；基线由 24 张扩为 30 张；补充数据模型、API、安全约束与验收标准 |
