FROM node:22-alpine

WORKDIR /app

COPY index.html sw.js ./
COPY scripts ./scripts
COPY src ./src
COPY styles ./styles

EXPOSE 3000

CMD ["node", "scripts/serve.mjs", "--port", "3000"]
