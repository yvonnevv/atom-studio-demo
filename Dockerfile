FROM node:20-alpine

WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
COPY data/.gitkeep ./data/.gitkeep

RUN mkdir -p /data && chown node:node /data

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4189 \
    DATA_FILE=/data/db.json

VOLUME ["/data"]
EXPOSE 4189
USER node

CMD ["node", "server.js"]
