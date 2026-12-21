# 国内网络可构建时通过构建参数替换基础镜像与 npm registry（compose 已设置默认值）
ARG NODE_IMAGE=node:24-bookworm-slim

# ── 基础阶段：固定 Node 24 与 pnpm 版本（与仓库 packageManager 一致）──────────
FROM ${NODE_IMAGE} AS base
ENV CI=true \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    PNPM_HOME=/pnpm
RUN corepack enable && corepack prepare pnpm@12.30.1 --activate
WORKDIR /app

# ── 依赖安装阶段：先复制清单以利用层缓存 ────────────────────────────────────
FROM base AS deps
ARG NPM_REGISTRY=https://registry.npmmirror.com
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm config set registry "$NPM_REGISTRY" \
 && pnpm install --frozen-lockfile

# ── 构建阶段：编译服务端与前端，并生成仅含生产依赖的服务端部署目录 ──────────
FROM deps AS build
COPY tsconfig.base.json ./
COPY server server
COPY web web
RUN pnpm --filter daydeck-server build \
 && pnpm --filter @daydeck/web build \
 && pnpm --filter daydeck-server deploy --prod /app/deploy

# ── 运行阶段：只包含编译产物、生产依赖与前端静态文件 ────────────────────────
FROM ${NODE_IMAGE} AS runtime
LABEL org.opencontainers.image.title="Daydeck" \
      org.opencontainers.image.description="自托管的个人人生助理 Web App（V0 基线）" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8916 \
    DATA_DIR=/data \
    TZ=Asia/Shanghai \
    LOG_LEVEL=info

WORKDIR /app

# 服务端代码位于 /app/server；packageRoot（process.cwd()）为 /app，
# 因此前端静态产物需要放在 /app/web/dist，迁移文件随服务端 deploy 输出位于 /app/server/migrations。
COPY --from=build /app/deploy /app/server
COPY --from=build /app/web/dist /app/web/dist
COPY scripts/verify-data.mjs /app/scripts/verify-data.mjs

RUN mkdir -p /data/files /data/thumbs /data/backups

EXPOSE 8916
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8916) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "server/dist/index.js"]
