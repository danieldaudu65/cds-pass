# CDS Pass API for Google Cloud Run.
# Cloud Build uses this when you push to GitHub (Cloud Run → continuous deployment, source: /server/Dockerfile).

# 1) Build the TypeScript.
FROM node:20-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# 2) Small runtime image with production packages only.
FROM node:20-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Cloud Run sets PORT (8080); main.ts listens on it.
EXPOSE 8080
USER node
CMD ["node", "dist/main.js"]
