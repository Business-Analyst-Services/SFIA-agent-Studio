# Build from the repo root so the agents/, data/ and site/ folders are included:
#   docker build -f assistant/Dockerfile -t muster .
FROM node:22-slim AS build
WORKDIR /app/assistant
COPY assistant/package*.json ./
RUN npm ci
COPY assistant/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
# Muster saves the code its agents build with git.
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/assistant /app/assistant
COPY agents /app/agents
COPY orchestrators /app/orchestrators
COPY data /app/data
# The meeting room draws Muster and the agents with the site's 3D models.
COPY site/menagerie.js /app/site/menagerie.js
COPY site/vendor /app/site/vendor
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
WORKDIR /app/assistant
CMD ["node", "dist/index.js"]
