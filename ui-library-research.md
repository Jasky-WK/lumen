# UI 库调研结果（基于既有记录 + 2026-12-15 补充核实）

| 项目 | 内容 |
| --- | --- |
| 调研日期 | 2026-12-15 |
| 目标 | 为「人生助理」自托管 Web App 选择 UI 基座与动效参考，替代/补充 `prd.md` §3 |
| 数据来源 | 本地既有资料 + GitHub API + 各项目官网/文档 + 第三方对比文章 |
| 口径说明 | Star 数与维护状态以 2026-12-15 GitHub API 为准；组件数量因统计口径不同会标注来源；价格与许可以官网为准 |
| 结论 | **主基座继续用 shadcn/ui；动效站只作灵感，V1 不引入；截图回归机制从既有调研中继承** |

---

## 1. 既有资料盘点

### 1.1 `D:\linshi\traecost\文档\UI组件库清单.md`（2026-12-14，17 个站点）

这是你唯一一份成体系的 UI 相关清单。它的原始结论是：

> 这些站全是 React / Tailwind / Web 技术栈，Lumo 是 Kotlin + Jetpack Compose，App 代码一个都不能直接抄。价值只有两处：看效果与交互思路；确认某个东西该不该自研。

收录内容分三类：

- **A 类（React + Tailwind + 动效，可复制源码）**：reactbits.dev、magicui.design、motion-primitives.com、sonaui.com、cult-ui.com、smoothui.dev、animata.design、kokonutui.com。
- **B 类（中文、真实演示、多框架、面向 AI）**：motionlab.uanx.online、kittenjam-motion-library.vercel.app、effectatlas.com、hatlas.site、guanmo-ai/ui-moments、webberui.com。
- **C 类（导航与多框架）**：LeiBox、componenthunt.dev、lands、PickUI。

同时记录了按效果速查表（数字滚动、玻璃拟态、卡片箔光、Toast、滑动删除、拖拽排序、图表、手风琴、关键帧曲线、列表错峰入场、共享元素转场）与许可警告：`reactbits` 为 MIT + Commons Clause，`webberui` 非开源。

**本次的价值变化**：新 App 从 Compose 换成 React Web，这份清单从「只能看」变成「大部分可直接用」。但其中的站点多是**动效素材库**，不是完整组件库，仍不能替代 shadcn/ui 这类基座。

### 1.2 `D:\linshi\traecost\文档\发布\Lumo-v3.1.0-beta8设计令牌与动效清单.md`（2026-12-15）

记录字号 5 档（28/22/17/14/11）、`Radius` 语义圆角档、`AppMotion` 四档动效（Off/Lite/Standard/Full）、`DesignTokenGuardTest` 守卫测试，以及「真机改前/改后截图因无设备未采集」的遗留问题。

**可继承的做法**：令牌集中定义 + 自动化守卫测试 + 必须附改前/改后截图。`prd.md` §7 已吸收。

### 1.3 `D:\linshi\traecost\文档\产品\开源记账应用调研-2026-12.md`（2026-12-14）

调研了 Leftovers、Ivy Wallet、MoneyBook、Expenso。与 UI 库选型直接相关的一条：

> Ivy Wallet 的 Home 模块有浅色和深色 **Paparazzi 快照测试**；建议 Lumo 把关键页面纳入固定设备尺寸、主题和示例数据的视觉回归。

**可继承的做法**：视觉回归不靠肉眼描述，而靠固定样例的截图 diff。新 App 用 Playwright / Storybook 截图基线实现同等效果（见 §5）。

### 1.4 `D:\lum` 知识库

- 全库关键词检索（组件库 / shadcn / Mantine / Tailwind / Radix 等）只命中一个 Halo 导航页备份和 JSON 图标映射，均非 UI 库资料。
- 封存归档 `知识库\40-资产\Lumen_Archive_2026-10-19.zip` 内有 `DESIGN.md`（约 74 KB）与 `AGENTS.md`（约 38 KB），属于设计规范与协作约定；本次未逐页展开，且旧项目为 GPL-3.0 衍生，不纳入本 App 的技术选型。
- **结论**：知识库没有可补充的 UI 库对比材料，选型依据以 §1.1–1.3 和本次外部调研为准。

---

## 2. 先分清三类东西

调研中发现很多「UI 库」其实不是一回事，混着比较会得出错误结论：

| 类型 | 代表 | 你拿到的是什么 | 升级方式 | 适合本项目吗 |
| --- | --- | --- | --- | --- |
| **成品组件包** | MUI、Ant Design、Mantine、Chakra、HeroUI、Arco | `node_modules` 里的组件 + 主题系统 | `npm update` 自动获得修复 | 部分适合；快但受默认设计语言约束 |
| **无样式原语（headless）** | Radix、Base UI、React Aria、Headless UI | 无障碍行为、键盘逻辑、状态机；无视觉 | 包升级 | 适合做底层，但要自己写全部样式 |
| **源码复制型（copy-in）** | shadcn/ui、Magic UI、React Bits、Motion Primitives | CLI 把源码写进你的仓库 | **不会自动更新**，自己维护 | **适合**：完全可控，符合「便于改动」 |
| **动效/灵感画廊** | LeiBox、Motion Lab、ui-moments、EffectAtlas、hatlas | 演示与代码片段，非组件体系 | 无 | 只看不引入 |

> 关键提醒：copy-in 模式代码归你，也意味着**上游修复不会自动流入**；`reactbits`、`webberui` 等许可限制的是「转售组件本身」，不是「用在你的产品里」，但要逐项确认。

---

## 3. 主流组件库对比（补齐 `prd.md` §3 的对比信息）

| 库 | 形态 / 许可 | 组件覆盖（来源） | 适用场景 | 优点 | 缺点 | 对本项目判断 |
| --- | --- | --- | --- | --- | --- | --- |
| **shadcn/ui** | copy-in / MIT；130,650 stars（API 12-15）；2026-07 起默认原语改为 Base UI | 官方文档约 59 项组件条目；基础件 + dashboard blocks；复杂表格基于 TanStack Table 示例 | Tailwind 项目、要完全掌控源码 | 零运行时 UI 依赖；无障碍继承原语；生态/AI 工具链最成熟；与令牌体系天然契合 | 组件数量少于成品库；复杂后台模式要自己拼；复制后不再自动修复；无内置 i18n；第三方分析提到 CLI 曾含 MCP SDK ReDoS（CVE-2026-0621），需保持 CLI 更新 | **继续作为主基座**（`prd.md` 已定） |
| **Mantine** | npm 包 / MIT；32,118 stars（API 12-15）；12-14 仍提交 | 约 143 组件 + 82 hooks；含 Dropzone、Notifications、Spotlight、Modals、Schedule、Charts、Form | 想要开箱即用全套工具、不想用 Tailwind | 组件+hooks 最齐；CSS Modules 无运行时开销；无付费层；MIT 可 fork | 主维护者集中（bus factor 风险）；屏幕阅读器测试被官方列为低优先；风格较固定 | **第一备选**：若 V1 发现自拼组件过多，整体替换 UI 层 |
| **MUI** | npm 包 / MIT 核心，X Pro/Premium 商业；约 94–99k stars | 约 62 个核心组件；MUI X 提供高级表格、日期、图表 | 企业后台、需要成熟主题与文档 | 覆盖广、文档强、社区大 | Material 烙印明显；Emotion 运行时开销；高级组件付费；定制 verbose | **不选**：风格与体积都不划算 |
| **Ant Design** | npm 包 / MIT；约 100k stars | 约 73 个核心组件；Table/TreeSelect/Cascader/Form 极强 | 数据密集的中后台、中文团队 | 中后台组件最全；ProComponents 免费 | 设计语言强势难改；包体大；第三方分析指出无障碍存在历史短板 | **不选**：个人助理不需要企业后台重组件 |
| **Chakra UI** | npm 包 / MIT；约 41k stars | 约 128 个组件；Ark UI 行为内核，Emotion 运行时 | 喜欢 style props、快速出界面 | 默认值好看；无障碍基础好；上手快 | v3 迁移造成社区分裂；style props 规模大了有性能顾虑 | 不选 |
| **HeroUI** | npm 包 / Apache-2.0（部分付费）；约 23–31k stars（来源不一） | 71–75+ 组件；React Aria + Tailwind v4 | 兼顾美观与可访问性的产品界面 | 可访问性好；v3 于 2026-03 重写 | 版本重写期，生态仍在追；部分能力付费 | 观察，不引入 |
| **daisyUI** | Tailwind 插件 / MIT；约 43k stars | 语义类名与主题；**不提供 React 行为组件** | 非 React 项目或只需样式主题 | 极轻；主题切换方便 | 没有对话框/焦点管理等交互逻辑 | 不选：不能替代组件库 |
| **Arco Design** | npm 包 / MIT；约 5.8k stars | 60+ 组件；Less/设计令牌 | 中文企业后台 | 中文本地化好 | 生态小、企业风 | 不选 |
| **Radix / Base UI / React Aria** | headless / MIT、MIT、Apache-2.0 | 基础原语与 hooks；React Aria 约 50 组件 + 40 hooks | 自建设计系统 | 无障碍与键盘行为最强；体积小 | 无视觉，全部样式自己写 | 作为 shadcn/ui 的底层，不单独引入 |

> 数据口径提示：不同第三方文章对同一库的组件数与 star 数存在差异（例如 HeroUI 23k 与 31k），本表优先采用 GitHub API 实测值与官网自报数量，差异处已标注。

---

## 4. 动效与灵感站补充对比（基于你的清单）

| 站点 / 项目 | 许可 | 规模（来源） | 源码可取 | 适用场景 | 优点 | 缺点 / 本项目处理 |
| --- | --- | --- | --- | --- | --- | --- |
| **reactbits.dev**（DavidHDev/react-bits） | **MIT + Commons Clause**，GitHub 标为 `Other`；54,299 stars（API 12-15，12-15 仍提交） | 221 个组件（官网 12-15）：文本 33、动画 39、组件 48、Micro 34、背景 67 | 是，copy-in / shadcn CLI | 文本动效、背景、微交互 | 数量最大；JS/TS × CSS/Tailwind 四种版本；有 Vue/Svelte/Solid 移植 | 不能转售组件本身；WebGL 背景耗电；V1 不引入，只借鉴 |
| **magicui.design**（magicuidesign/magicui） | **MIT**；24,218 stars（API 12-15，12-15 仍提交） | 150+ 免费组件（官网） | 是，`@magicui` shadcn CLI | 营销页动效、Number Ticker | 与 shadcn/ui 同栈同 CLI；可访问性依赖 Motion | 几乎全是装饰性组件；不提供日期/表格等功能件；Pro 为付费模板；V1 不引入 |
| **motion-primitives.com** | MIT；约 6,779 stars（第三方 10 月统计） | 32 个（你的清单），项目自称 beta | 是，自有 CLI / 手动复制 | 产品内「克制动效」 | 小而精，最接近日常 App 需要的动效 | 数量少；beta；V1 不需要专门引入 |
| **cult-ui.com / kokonutui.com / animata.design / smoothui.dev / sonaui.com** | 多为 MIT（需逐项确认） | Cult 6,654 stars、Kokonut 2,188 stars（第三方 10 月）；Animata 约 181、SmoothUI 未核实 | 是，shadcn registry / 复制 | 特殊交互、AI 输入、手写动画 | 风格统一，和 Tailwind 兼容 | 与本项目需求重合度低；只看不引 |
| **webberui.com** | **非开源许可**；繁中文档 | 533 组件 / 114 模板，其中 399 免费（WebberUI 自述 10-14） | 可取得源码，但许可受限 | 灵感参考 | 中文本地化组件 26 个；数量大 | 许可不允许自由再分发；**不得复制代码** |
| **guanmo-ai/ui-moments** | MIT；667 stars（API 12-15，11-26 创建） | 884 示例（你的清单） | 是 | 按精确源文件路径找交互效果 | 示例带路径，便于定位实现 | 画廊而非库；新项目，star 少 |
| **LeiBox / componenthunt.dev / lands / PickUI** | 站点性质不同 | LeiBox 提供 React/Vue/Svelte/Solid/Preact/原生 TS 六版 | 视组件而定 | 跨框架找效果 | LeiBox 有 `npx skills add` 工作流，适合让 AI 按效果检索 | 不是运行时依赖；作为检索工具保留 |
| **motionlab / kittenjam / effectatlas / hatlas** | 沿用你的 2026-12-14 记录，本次未二次核实 | 160 / 327 / 43 / 166 个效果 | 多为 CSS/JS 片段 | 调参、AI 提示词、动效灵感 | Motion Lab 支持 CSS 变量调参；effectatlas 注释面向 AI | 与 V1 无关；保留在灵感清单即可 |

**新增但值得知道的两个**：

- **Aceternity UI**：自有许可（非 MIT），免费 116+ 组件，付费 $169–199 起；落地页效果强，但限制转售主题/模板。
- **Motion（原 Framer Motion）**：开源动画引擎，多数动效库的底层依赖。若只需要一两个动画，直接用它比引入整套画廊更轻。

---

## 5. 按需求速查：新 App 每个功能该用什么

| 需求 | 推荐 | 备选 | 说明 |
| --- | --- | --- | --- |
| 按钮、输入框、对话框、下拉、Tabs、表单字段 | shadcn/ui | Mantine | 主基座，代码进仓库可改 |
| 日期 / 时间选择 | shadcn/ui + `react-day-picker` | Mantine `DatePickerInput`、MUI X（商业） | 重复任务的月末夹取逻辑自己写，不依赖库 |
| 订阅 / 文件列表（排序、筛选、分页） | `@tanstack/react-table` | Mantine Table | 与 PRD §3 一致 |
| 任务拖拽排序 | `dnd-kit` | — | shadcn/ui 不含拖拽 |
| 文件拖拽上传 | `react-dropzone` | Mantine `@mantine/dropzone` | 服务端 multer 落盘 |
| 轻提示与「撤销完成」条 | `sonner` | Mantine `@mantine/notifications` | 撤销必须走服务端事务 |
| 命令面板 `Ctrl/Cmd+K` | `cmdk`（V1.1） | Mantine `@mantine/spotlight` | V1 不做 |
| 统计图表 | 暂不做；需要时用 Recharts | Mantine Charts | V1 只有统计条，不用图表库 |
| 微交制动效 | 手写 CSS + Motion | Motion Primitives | 一屏只留一个主动效，避免动效堆叠 |
| 视觉回归 | Playwright 截图基线 | Storybook + Chromatic | 借鉴 Ivy Wallet 的 Paparazzi 思路；对应 `prd.md` §7 |
| 图标 | `lucide-react` | — | MIT，已确认 |
| 绝对不要 | React Bits 的 WebGL 背景、Magic UI 的营销页特效、WebberUI 代码 | — | 许可或性能不划算 |

---

## 6. 最终建议

1. **基座不变**：`shadcn/ui + Tailwind CSS 4 + lucide-react`（`prd.md` §3 已定），本次调研未发现需要推翻的理由。
2. **补充依赖保持最小**：只加 `@tanstack/react-table`、`dnd-kit`、`react-dropzone`、`date-fns`、`sonner`、`zod`；它们都是功能库，不是整套 UI 体系。
3. **三类「灵感库」区别对待**：
   - 允许借鉴思路：Motion Primitives、Cult UI、Kokonut UI、ui-moments、LeiBox。
   - 仅看效果不复制：React Bits（Commons Clause）、Aceternity（自有许可）、WebberUI（非开源）。
   - 完全忽略：营销页背景/3D/纹理类特效，会拖慢手机端且 NAS 自托管场景没有营销页。
4. **许可护栏**：`README.md` 写明本工程 MIT；CI 中加 `license-checker`，禁止把 `NOASSERTION`/Commons Clause 的依赖写入生产依赖；复制粘贴的代码在文件头标注来源与许可。
5. **视觉纪律继承**：把 Lumo 的令牌守卫测试与 Ivy Wallet 的截图回归合并成新 App 的 `docs/design/` 基线流程——这正是两个旧项目最缺的东西。

---

## 7. 对 `prd.md` 的影响

`prd.md` v0.2 §3 的核心结论（选 shadcn/ui、备 Mantine、拒绝 MUI/Ant/Arco）经本次调研**仍然成立**。建议后续在 §3 补三句话即可，不必重写：

- 补充 shadcn/ui 的维护风险：copy-in 代码不随上游更新；CLI 需保持最新版本。
- 补充 Mantine 的量化信息：约 143 组件 + 82 hooks、CSS Modules、无付费层，但主维护者集中。
- 补充许可护栏与视觉回归工具（Playwright 截图）到 §11 非功能需求。

---

## 8. 主要来源

- 本地：`D:\linshi\traecost\文档\UI组件库清单.md`、`文档\发布\Lumo-v3.1.0-beta8设计令牌与动效清单.md`、`文档\产品\开源记账应用调研-2026-12.md`
- GitHub API：`shadcn-ui/ui`、`mantinedev/mantine`、`DavidHDev/react-bits`、`magicuidesign/magicui`、`guanmo-ai/ui-moments`（均 2026-12-15 读取）
- 项目官网/文档：ui.shadcn.com、mantine.dev、reactbits.dev、magicui.design、motion-primitives.com
- 第三方对比：snapcn.dev（2026-10）、webberui.com 指南（2026-10-14）、forgeui.org（2026）、tekivex-ui 竞品分析（2026-08-10）、nexus-ui.com（2026-12-07）、adminlte.cn（2026）
- 说明：第三方文章中的 star 数、组件数与价格仅作交叉验证，冲突处以 GitHub API 和官网为准
