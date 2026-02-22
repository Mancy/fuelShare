FROM node:18-alpine

WORKDIR /app

COPY package.json ./
RUN npm install

COPY . .

# Create data directory with permissions
RUN mkdir -p data && chown -R node:node data && chmod 777 data

EXPOSE 3000

CMD ["node", "server.js"]
