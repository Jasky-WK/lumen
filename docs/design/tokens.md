# Daydeck 设计令牌（Design Tokens）

当前 V0 页面按 `product-preview.html` 重建，运行时样式与 CSS 变量集中定义在 `web/src/styles/preview.css`（由 `web/src/styles/index.css` 引入）；本文件与截图基线同步记录设计令牌的语义约定，业务组件禁止随意硬编码颜色、圆角、字号等像素值；调整令牌或样式必须同步更新 `docs/design/screenshots/` 基线。

## 1. 颜色

### 品牌与语义色

| 令牌 | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--brand` | `#4C7DF0` | `#7DA0FF` | 品牌主色、主按钮、进度、选中态 |
| `--brand-strong` | `#3565DB` | `#9BB6FF` | 悬停与强调文字 |
| `--brand-soft` | `#EAF0FF` | `#1B2944` | 选中背景、图标底 |
| `--brand-contrast` | `#FFFFFF` | `#0B1220` | 品牌底上的文字 |
| `--danger` | `#E87461` | `#F08A78` | 逾期、危险、高优先级 |
| `--danger-bg` | `#FDEEEB` | `#3A2321` | 危险标签底 |
| `--danger-cvd` | `#D55E00` | `#FF9D5C` | 色弱替代危险色 |
| `--success` | `#2E9E6B` | `#57C48F` | 完成、成功、正常状态 |
| `--success-bg` | `#E8F6EF` | `#18352A` | 成功标签底 |
| `--success-cvd` | `#0072B2` | `#6AB8FF` | 色弱替代成功色 |
| `--warning` | `#B7791F` | `#E3B15C` | 提醒、预算、待处理 |
| `--warning-bg` | `#FCF3E2` | `#3A2E1A` | 提醒标签底 |

### 中性色

| 令牌 | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#F4F6FB` | `#0F1319` | 页面背景 |
| `--surface` | `#FFFFFF` | `#161C26` | 卡片、侧栏、底部导航 |
| `--surface-2` | `#FBFCFF` | `#1A2230` | 次级块（任务行、提示块） |
| `--surface-3` | `#F1F4FA` | `#1F2938` | 图标底、轨道、分段控件底 |
| `--ink` | `#141C2B` | `#EAF0FA` | 主文字 |
| `--ink-soft` | `#2B3547` | `#D2DAE8` | 次级标题 |
| `--muted` | `#68758C` | `#9AA7BC` | 辅助文字 |
| `--muted-strong` | `#4D596E` | `#B3BFD1` | 导航/按钮文字 |
| `--line` | `#E3E8F1` | `#263040` | 1px 语义边框 |
| `--line-strong` | `#D2DAE7` | `#344156` | 输入聚焦/分隔加强 |

### 文件类型色

| 令牌 | 用途 |
| --- | --- |
| `--file-pdf` / `--file-pdf-bg` | PDF 文件图标 |
| `--file-image` / `--file-image-bg` | 图片文件图标 |
| `--file-doc` / `--file-doc-bg` | 文档/表格图标 |
| `--file-archive` / `--file-archive-bg` | 压缩包图标 |

## 2. 字号与字体

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--text-display` | 28px | 页面主标题 |
| `--text-page` | 22px | 次级页面标题 |
| `--text-title` | 17px | 卡片/抽屉标题 |
| `--text-body` | 14px | 正文 |
| `--text-caption` | 11px | 标签、辅助说明 |
| `--font-scale` | 1（上限 1.35） | 用户字号缩放预留 |

字体使用系统字体栈（`--font-sans`），不引入 Web 字体；金额、日期、计数统一使用 `.num` 的 `tabular-nums` 等宽数字。

## 3. 圆角

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--radius-cell` | 12px | 小图标、紧凑按钮 |
| `--radius-field` | 14px | 输入框、按钮、导航项 |
| `--radius-chip` | 18px | 标签/胶囊 |
| `--radius-row` | 22px | 列表行、统计卡、订阅卡 |
| `--radius-card` | 24px | 常规卡片 |
| `--radius-hero` | 26px | Hero 区域 |
| `--radius-sheet` | 28px | 导航 Hero、抽屉 |
| `--radius-panel` | 36px | 大面板预留 |

卡片规则：实心底 + 1px 语义边框 + 24px 圆角；玻璃/模糊仅用于控件层（如需要），不用于内容卡。

## 4. 阴影、焦点与布局

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--shadow-card` | 低对比双层阴影 | 卡片、统计卡、导航卡 |
| `--shadow-float` | 较高阴影 | 抽屉/浮层 |
| `--focus-ring` | 3px 品牌色光环 | `:focus-visible` 可见焦点 |
| `--sidebar-width` | 232px | 桌面侧栏 |
| `--mobile-bar-height` | 56px | 移动端顶栏 |
| `--mobile-nav-height` | 64px | 移动端底部 4 Tab |
| `--content-max` | 1180px | 主内容最大宽度 |
| `--touch-target` | 40px | 最小触摸目标 |

## 5. 动效四档

| 档位 | 行为 |
| --- | --- |
| `Off` | `--motion-fast/base: 0ms`（`data-motion="off"`） |
| `Lite` | 60/80ms（`data-motion="lite"`） |
| `Standard`（默认） | 140/200ms，`cubic-bezier(0.22, 0.61, 0.36, 1)` |
| `Full` | 在 Standard 基础上允许一屏一个主强调动效，不阻塞交互 |

系统 `prefers-reduced-motion: reduce` 时自动降为 `Off`。V0 页面仅使用不透明度/边框/位移等轻量过渡，无持续动画。

## 6. 视觉基线与纪律

- 基线共 30 张：3 断点（360×800、768×1024、1280×800）× 2 主题（light/dark）× 5 页面（today / tasks / subscriptions / settings / agent）。
- 基线文件命名：`<theme>-<page>-<width>x<height>.png`，位于 `docs/design/screenshots/`，**纳入 git，不得 gitignore**。
- 截图固定条件：Playwright 固定版本（`@playwright/test@1.66.1`）、Microsoft Edge（`msedge` 通道，Chromium 内核）、`locale=zh-CN`、`timezoneId=Asia/Shanghai`、`deviceScaleFactor=1`、`?theme=light|dark` 强制主题、截图前 `document.fonts.ready`、`animations: disabled`、`maxDiffPixelRatio: 0.01`。
- 示例数据固定为 `web/src/lib/data.ts` 中的静态数据（日期固定为 2026-12-15），不依赖当前时间或网络；导航页/文件柜入口默认通过 iframe 加载外部服务地址，不纳入像素基线。
- 更新流程：`pnpm build && pnpm test:visual:update`，人工检查差异后与代码一同提交；无基线的 UI 改动不合并。
- 说明：V0 基线在 Windows x64 + Edge（Chromium）上生成，与 `product-preview.html` 已逐页像素对比一致；在 Linux CI 上首次校验若因字体渲染出现亚像素差异，需在对应平台重新生成基线并在 PR 中说明，差异阈值不得随意放宽。
