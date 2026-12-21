# 许可证与来源清单

本工程代码为 MIT（见根目录 `LICENSE`）。生产依赖许可证可通过 `pnpm license:check` 扫描（当前锁定依赖均通过，未出现 GPL/AGPL/LGPL/SSPL/UNLICENSED/NOASSERTION）。

## 复制进仓库的组件

| 组件/文件 | 来源与参考 | 许可证 | 说明 |
| --- | --- | --- | --- |
| `web/src/styles/preview.css` | 从本仓库 `product-preview.html` 内联样式完整迁移（项目自有设计稿） | MIT | 由 `web/src/styles/index.css` 引入，不再使用旧版 `tokens.css` / `app.css` |
| `web/src/lib/data.ts` | 演示数据与文案移植自 `product-preview.html` 与 PRD 示例（项目自有） | MIT | 日期固定为 2026-12-15，无第三方数据 |

## 主要运行时依赖

| 依赖 | 许可证 |
| --- | --- |
| Fastify 5 / @fastify/static / @fastify/cookie | MIT |
| @node-rs/argon2 | MIT |
| @fastify/multipart | MIT |
| @napi-rs/image | MIT |
| better-sqlite3 | MIT |
| zod | MIT |
| node-cron | ISC |
| dotenv | BSD-2-Clause |
| React / React DOM | MIT |
| Vite / @vitejs/plugin-react | MIT |

> 与 Lumo 记账软件、旧 Lumen Flutter 归档（GPL-3.0）无源码复用关系；本仓库不包含其源码。
