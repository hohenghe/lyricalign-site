# LyricAlign 站点：NorthFlank 部署镜像
#
# 与 Cloudflare 那套跑的是同一份 src/index.js：
#   Cloudflare →  export default { fetch }  → workerd
#   NorthFlank →  export { handle }          → 本文件里的 Node HTTP 服务
#
# 只需要一个外部依赖：pg（附件与工单都存 Postgres）。
# 安装包在 public/dl/ 里，由静态服务直接发，带 Range，不依赖对象存储。

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=10000

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY server ./server
COPY public ./public

# 非 root 运行。alpine 的 node 用户已存在（uid 1000）。
RUN mkdir -p /app/logs && chown -R node:node /app
USER node

# NorthFlank 默认健康检查可以指向 /api/status（返回 200 的 JSON，不读库也能回）
EXPOSE 10000
CMD ["node", "server/index.mjs"]
