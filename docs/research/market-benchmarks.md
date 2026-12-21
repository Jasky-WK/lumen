# 同类产品调研与可采纳建议

> 调研日期：2026-12-21。范围：待办清单/任务管理工具，以及订阅管理/订阅跟踪产品。价格与功能会变动，本文只保留对 Daydeck 有产品决策价值的内容；具体数字以各厂商官方页面为准。

## 一、结论摘要

1. **待办产品的护城河不是“更多字段”，而是低摩擦录入、可撤销、重复规则正确、今日视图可信。** Todoist、TickTick、Things 3、Apple 提醒事项在 2026 年都把“快速添加 + 实时识别 + 可撤销”作为核心交互。
2. **行业共识是“AI 起草、用户批准”，不是静默自动排程。** Todoist Ramble、TickTick AI 语音、Sunsama Autoplan 都先给预览再确认；全自动排程（Motion）反而伴随“无法排入”“过度重排”的批评。这与 Daydeck PRD 的 G7「受控 AI 整理」一致。
3. **重复任务必须支持“只改这一次 / 改规则”和按完成时间重复。** Things 3.23、TickTick 2026-12 更新都补齐了这一点；月末夹取（1/31 → 2/28）Daydeck PRD 已写，但实现时要一并覆盖。
4. **订阅管理正在从“记录”走向“提醒 + 取消引导”。** Rocket Money、Emma、Subby、支付宝/微信支付都把续费前提醒、免费试用转付费、涨价预警作为核心；但“代客取消”受渠道限制，不能轻易承诺。
5. **中国场景要特别处理自动续费渠道。** 法规要求自动续费扣款前显著提醒；支付宝、微信支付、iOS、银行 App 各有自己的解约入口。Daydeck 应记录计费渠道并给出渠道专属取消指引，而不是假装能一键取消。
6. **不要接银行直连。** Rocket Money / Monarch / Copilot / Emma 依赖 Plaid 等聚合，维护成本高且带来数据隐私负担；Subby、Bobby 用“手工录入 + 文件导入”反而更适合自托管、单用户、局域网优先的 Daydeck。
7. **订阅数据只描述持续支出与权益，不进入资产负债。** 这符合 Daydeck 现有 PRD 边界，也避免把订阅管理做成记账软件。
8. **Microsoft To Do 已进入退役倒计时（官方：2027-06-30），Height 已于 2025-09-24 停服。** 两者不应作为参考对象或集成目标。

## 二、待办清单：建议采纳

| 建议 | 参考来源 | Daydeck 落地方式 | 阶段 | 优先级 |
| --- | --- | --- | --- | --- |
| 快速添加 + 实时解析 + 一键撤销识别 | Todoist Quick Add、TickTick 智能日期、Apple 提醒事项自然语言 | 顶部输入框支持中文日期/优先级/标签识别，识别结果高亮，可点击或退格撤销 | V1 | P0 |
| 今日视图可信：逾期、今日、未来 7 天分区 | Todoist Today、TickTick Suggested Tasks、MS To Do 建议面板 | Today 一屏显示今日到期、逾期、7 天内续费、最近文件；各区最多 3 条并可展开 | V1 | P0 |
| 重复任务：按完成时间重复、只改这一次/改规则、月末夹取 | Things 3.23、TickTick 2026-12 更新 | 服务端保存重复规则；改期时询问“仅本次/规则”；生成下一实例时复制未删除子任务树并重置状态 | V1 | P0 |
| 完成/删除/改期后 8 秒撤销条，且撤销走服务端事务 | Todoist、TickTick、Daydeck 预览稿 | 保留现有前端交互，V1 改为服务端事务；若后续实例已被修改则拒绝撤销并提示 | V1 | P0 |
| 多级子任务与批量操作 | Todoist 多级子任务、TickTick 批量移动、Apple 提醒事项 27 批量编辑 | PRD 要求无限层级子任务；V1 先实现 API 与批量完成/改期/删除，V1.1 再做命令面板 | V1 / V1.1 | P0 / P1 |
| 提前提醒与持续提醒 | TickTick 持续提醒、Todoist 自定义提醒、Apple Urgent 闹钟 | V1 支持到点提醒 + 提前 N 分钟；持续提醒作为 V1.1 候选，不做位置提醒 | V1 / V1.1 | P1 |
| 日历与时间块：先旁路显示，后写回 | TickTick 原生日历、Todoist 日历布局、Sunsama 双向同步 | V1.1 日历预览先显示任务与事件；是否写回外部日历单独评估，避免一开始做双向同步 | V1.1 | P1 |
| 命令面板 `Cmd+K` 与全局快速录入 | Todoist、Notion、TickTick | 等真实 API 完成后再做，避免演示态快捷键指向空接口 | V1.1 | P2 |
| AI 只生成候选，用户确认后批量导入 | Todoist/TickTick AI 预览、Sunsama Autoplan、Daydeck PRD G7 | Agent 模板执行结果先预览，再由用户勾选导入；不自动改写原文件、不静默写业务表 | V1.1 | P0 |
| 乐观更新与本地优先手感 | TickTick、Things 3、OmniFocus | 单用户 NAS 场景不要求完整离线，但前端应乐观更新并在失败时回滚 | V1 | P1 |

## 三、订阅管理：建议采纳

| 建议 | 参考来源 | Daydeck 落地方式 | 阶段 | 优先级 |
| --- | --- | --- | --- | --- |
| 续费前提醒，默认可配置 | 中国自动续费法规、支付宝/微信支付、Rocket Money、Subby | PRD 当前默认 3 天；建议改为**默认 5 天且可配置**，更符合国内自动续费提醒口径 | V1 | P0 |
| 免费试用结束前提醒 + 转正价格 | Subby、Rocket Money、Apple App Store | 订阅增加 `trial_end`、`trial_to_paid_price`；试用不计入月均，首次扣款前提醒 | V1 | P0 |
| 记录计费渠道，给出渠道专属取消指引 | Rocket Money 无法代取消 Apple/Google 等渠道、支付宝/微信/银行/iOS 解约入口 | 增加 `billing_channel`（apple/google/支付宝/微信/银行/商户）；展示对应关闭路径，不承诺代取消 | V1 | P0 |
| 年化/月均 + 未来 12 个月付款汇总 + 按付款方式拆分 | Subby、Bobby、Copilot | 在现有月均/年化基础上增加“未来一年付款表”和按卡/账户拆分 | V1 / V1.1 | P1 |
| 涨价提醒与价格历史 | Rocket Money、Emma、Apple 价格上调通知 | 保存价格变更记录；展示本次涨价幅度与生效日期，接入提醒引擎 | V1.1 | P1 |
| 文件/CSV 导入，而非银行直连 | Subby PRO、YNAB 文件导入 | V1.1 支持 CSV/对账单文本导入重复扣款候选，用户勾选确认；不接 Plaid/开放银行 | V1.1 | P1 |
| 省钱模拟器基于真实数据 | Rocket Money 议价、Monarch Forecasting | 保留现有模拟器演示，但 V1 用真实订阅数据计算年化节省、回本周期；不做游戏化 | V1.1 | P2 |
| 凭证与隐私最小化 | Bobby、Subby 本地存储；Rocket Money 只读连接 | 凭证字段仅存必要信息，不存银行密码；服务端加密或受限字段展示；导出时脱敏 | V1 | P0 |

## 四、暂缓或不建议采纳

| 方向 | 原因 | 结论 |
| --- | --- | --- |
| 全自动 AI 排程 | Motion 式自动重排争议大，且需要时长/日历/冲突处理完整链路 | 不做；只做 AI 起草 + 用户确认 |
| 银行直连与自动订阅发现 | Plaid 等聚合维护成本高、隐私负担重，与 NAS 自托管定位不符 | 不做；用手工录入 + CSV 导入 |
| 一键代客取消订阅 | Rocket Money 也覆盖不了 Apple/Google/Amazon/PayPal 等渠道 | 不承诺；只给渠道专属指引 |
| 团队协作、共享项目、指派评论 | Daydeck 是单用户、局域网优先产品 | V2 之前不做 |
| 游戏化、习惯打卡、番茄钟、倒数日 | TickTick 的强项，但超出 Daydeck G1–G7 范围 | 不做 |
| 位置提醒、Urgent 闹钟、桌面小组件 | 依赖移动系统能力，价值低于日期/持续提醒 | 暂缓 |
| 把订阅金额计入资产负债 | PRD 明确订阅是持续支出与权益，不属于记账 | 保持边界 |
| 以 Microsoft To Do / Height 为参照 | To Do 2027-06-30 退役；Height 2025-09-24 停服 | 排除 |

## 五、对当前 PRD 的具体调整建议

1. **续费提醒天数**：`prd.md` S3 写“续费前 3 天提醒”，建议改为“默认 5 天、可配置”，以覆盖国内自动续费监管口径；实现仍按 `remind_days_before` 字段处理。
2. **订阅字段扩展**：在现有字段上增加 `billing_channel`、`trial_end`、`trial_to_paid_price`、`price_history`，为提醒和取消指引提供数据基础。
3. **重复任务语义**：在 §4.2 已写“按完成时间重复、月末夹取”的基础上，补充“只改这一次 / 改规则”的交互与服务端规则版本字段。
4. **撤销范围**：§4.2 的 8 秒撤销条已正确；实现时增加“后续实例已被修改则拒绝撤销”的冲突检测，避免覆盖用户修改。
5. **Agent 边界**：§4.10 的“预览 → 确认 → 批量导入”与行业共识一致，保持；不要增加“自动写入”开关。

## 六、主要参考来源

### 待办类

- Todoist 2026 更新日志：<https://www.todoist.com/help/todoist/product-updates/2026-changelog-HD3jJAtLd>
- Todoist 定价与功能：<https://www.todoist.com/pricing>
- TickTick 更新动态：<https://ticktick.com/public/changelog/en.html>
- 滴答清单帮助中心（更新/AI/MCP）：<https://help.dida365.com/articles/6950689674532749312>、<https://help.dida365.com/articles/7502990612036059136>
- Things 3 状态与 3.23 重复任务说明：<https://culturedcode.com/status>、<https://culturedcode.com/things/blog/2026/08/repeating-to-dos-refined/>
- Apple 提醒事项 iOS 27 说明：<https://support.apple.com/zh-hk/149076>
- Microsoft To Do 迁移公告：<https://support.microsoft.com/en-us/planner/to-do-to-planner>
- Notion Agent / 重复数据库模板：<https://www.notion.com/zh-cn/help/notion-agent>、<https://www.notion.so/zh-cn/help/guides/automate-work-repeating-database-templates>
- Sunsama：<https://sunsama.com/>；Motion 自动排程说明：<https://www.usemotion.com/help/time-management/auto-scheduling>

### 订阅管理类

- Rocket Money 定价与取消限制：<https://help.rocketmoney.com/en/articles/2217739-how-much-does-rocket-money-cost>
- Rocket Money 订阅管理功能：<https://rocketmoney.com/learn/personal-finance/best-budgeting-apps>
- Bobby App Store：<https://apps.apple.com/cn/app/bobby-track-subscriptions/id1059152023>
- Subby 订阅清单与导入指南：<https://subby.online/zh-cn/guides/see-all-subscriptions.html>、<https://subby.online/zh-tw/faq.html>
- Monarch 定价：<https://www.monarch.com/pricing?p=4>

> 说明：Copilot Money、Emma、YNAB 的功能点来自 2026 年第三方评测与官网，本文只采用与 Daydeck 决策相关的共识部分，未把争议数字写入结论。
