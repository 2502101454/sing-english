FROM node:24-bookworm-slim AS dependencies

WORKDIR /build
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:24-bookworm-slim AS runtime

ENV NODE_ENV=production PORT=3000
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils fonts-dejavu-core tesseract-ocr tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*
COPY --from=dependencies /build/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY .env.example ./
COPY Dockerfile .dockerignore .gitignore ./
COPY setup-finch.sh sing-english-finch.sh finch-compose.yaml ./
COPY README.md README.zh-CN.md AGENTS.md ./
COPY docs ./docs
COPY .kiro/specs/english-shadowing-trainer ./.kiro/specs/english-shadowing-trainer
RUN mkdir -p /app/data

# The host-side Compose mapping stays on loopback. No data or key is baked in.
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=6 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "src/container-server.js"]
