# ---- Stage 1: build the marketing site (site/) ----
FROM node:20-alpine AS site-builder
# TEMPORARY (reverted in the next commit): a data-only Railway fork must not start any app.
RUN echo "data-only fork: no app is built" && exit 1
WORKDIR /app/site
COPY site/package*.json ./
RUN npm ci
COPY site/ ./
# The Довідка guides are rendered from TechDocs/guides/*.md (site/scripts/guides-plugin.mjs).
COPY TechDocs/guides/ ../TechDocs/guides/
RUN npm run build
# -> /app/site/dist/{index,pos,live,compare,404}.html, dovidka/**/index.html,
#    sitemap.xml, llms.txt, assets/* — prerendered static HTML (client build +
#    SSR build + scripts/prerender.mjs), no runtime SSR.

# ---- Stage 2: backend runtime ----
FROM node:20-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY tsconfig.json ./

# Install dependencies (incl. dev for build)
RUN npm ci

# Copy source, migrations, landing page, upload placeholder
COPY src/ ./src/
COPY public/ ./public/
COPY migrations/ ./migrations/
COPY --from=site-builder /app/site/dist ./site/dist
RUN mkdir -p data/pos-uploads logs

# Build and drop devDependencies
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production

EXPOSE 3000

# Railway injects PORT at runtime
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node -e "const p=process.env.PORT||process.env.API_PORT||3000; require('http').get('http://127.0.0.1:'+p+'/health', r=>{process.exit(r.statusCode===200?0:1)}).on('error',()=>process.exit(1))"

# Apply LIVE schema (idempotent) + POS schema, then start API
CMD ["sh", "-c", "node dist/pos/migrate.js && node dist/index.js"]
