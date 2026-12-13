FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js ./
COPY gemini-edit/validation.mjs ./gemini-edit/validation.mjs
USER node
EXPOSE 8080
CMD ["node", "server.js"]
