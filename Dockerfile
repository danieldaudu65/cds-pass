# CDS Pass API for Google Cloud Run.
# Cloud Build uses this when you push to GitHub (Cloud Run trigger, Dockerfile at the repository root).
# Same as server/Dockerfile; this copy exists because the trigger looks for /Dockerfile.
# Works whether the build starts from the repository root or from the server folder.

# 1) Build the TypeScript.
FROM node:20-slim AS build
WORKDIR /src
COPY . .
# If the build started at the repository root, use the server folder; otherwise this already is it.
RUN if [ -f server/package.json ]; then cp -r server /app; else mkdir -p /app && cp -r . /app; fi
WORKDIR /app
RUN rm -rf node_modules dist && npm ci && npm run build

# 2) Small runtime image with production packages only.
FROM node:20-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Cloud Run sets PORT (8080); main.ts listens on it.
EXPOSE 8080
USER node
CMD ["node", "dist/main.js"]
