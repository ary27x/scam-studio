# Scam Studio production image: Node 26 (npm 11 honours "allowScripts" in package.json),
# headless Chromium for rendering, ffmpeg via ffmpeg-static. Secrets are passed at runtime as environment variables.
FROM node:26-bookworm-slim

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PORT=3000

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && npx playwright install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm

COPY src ./src
COPY public ./public
COPY tsconfig.json ./

# Writable dirs for generated output and the downloaded Whisper model.
RUN mkdir -p output .cache && chown -R node:node output .cache
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/options').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "src/server.ts"]
