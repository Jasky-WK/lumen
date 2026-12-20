# 视觉回归基线说明

## 覆盖矩阵（30 张）

| 页面 | 路由 | 浅色 | 深色 |
| --- | --- | --- | --- |
| Today | `#/today` | `light-today-*.png` | `dark-today-*.png` |
| 待办任务 | `#/tasks` | `light-tasks-*.png` | `dark-tasks-*.png` |
| 订阅与会员 | `#/subscriptions` | `light-subscriptions-*.png` | `dark-subscriptions-*.png` |
| 设置 | `#/settings` | `light-settings-*.png` | `dark-settings-*.png` |
| Agent 控制台 | `#/agent` | `light-agent-*.png` | `dark-agent-*.png` |

每个页面 × 主题在以下三个视口各截一张：

- `360x800`（移动端窄屏）
- `768x1024`（平板）
- `1280x800`（桌面）

文件位置：`docs/design/screenshots/<theme>-<page>-<width>x<height>.png`。

导航页与文件柜在正常导航下分别由 `<iframe>` 加载外部服务地址（SunPanel / OpenList，默认 `http://localhost:3002` / `http://localhost:5244`），内容取决于外部服务与网络状态，因此不纳入稳定的像素基线；这两个入口的加载逻辑由 `tests/smoke.spec.ts` 覆盖。`#/settings`、`#/agent` 等未出现在侧栏主导航的路由也支持 `#/<page>` 直达（与预览页一致，外层页面本身通过侧栏「设置 / Agent 控制台」进入）。

## 固定条件

- Playwright：`@playwright/test@1.66.1`（锁文件固定），默认使用系统已安装的 Microsoft Edge（Chromium 通道 `msedge`）；可通过环境变量 `PLAYWRIGHT_CHANNEL` 切换为其他通道（如 `chromium`）
- 时区：`Asia/Shanghai`；语言：`zh-CN`
- 主题：通过 `?theme=light|dark` 强制，不依赖系统偏好（应用用 `body.dark` 表示深色，`?theme=dark` 初始即深色）
- 数据：`web/src/lib/data.ts` 中的静态示例（移植自 `product-preview.html`）；日期固定为 2026-12-15；浏览器 `localStorage` 在每次测试的独立上下文中为空
- 动效：`emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })` + `animations: 'disabled'`
- 字体：系统字体栈；截前等待 `document.fonts.ready`
- 差异阈值：`maxDiffPixelRatio: 0.01`，`threshold: 0.2`
- 视口截图（非整页），设备像素比 1

## 视觉来源

`web/src/styles/preview.css` 从仓库内 `product-preview.html` 的内联样式完整迁移；React 页面与组件按预览稿的 DOM 结构、类名、文案与交互逐项重建。当前 30 张基线在 Windows 上使用 `msedge` 通道生成，与 `product-preview.html` 在相同视口/主题下逐页像素对比仅存在字体抗锯齿级别的亚像素差异（iframe 外链页面除外）。

## 使用方式

```bash
# 先构建前后端
pnpm build

# 生成/更新基线（写入 docs/design/screenshots/）
pnpm test:visual:update

# 校验当前页面与基线一致（Playwright 自动启动/复用 8916 服务）
pnpm test:visual
```

## 基线审查规则

- UI 改动必须同时提交更新后的基线截图；评审时对比截图与改动说明。
- 不允许在无说明的情况下修改阈值、视口或固定数据。
- 不同平台 / 浏览器通道的字体抗锯齿可能产生亚像素差异；若在 CI 平台重新生成基线，需在 PR 中说明平台、浏览器版本与差异范围。
