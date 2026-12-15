ARG NODE_RUNTIME_IMAGE=docker.n8n.io/n8nio/n8n:3.5.8
FROM ${NODE_RUNTIME_IMAGE}
ENV NODE_ENV=production
USER root
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=node:node src ./src
USER node
ENTRYPOINT ["node"]
CMD ["src/server.mjs"]
