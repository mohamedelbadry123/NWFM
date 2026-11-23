FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:prod && npm run build:operations

# The operations team's application: build with `--target operations`.
FROM nginx:alpine AS operations
COPY nginx.operations.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/operations-web/browser /usr/share/nginx/html

# The management application, and the default target.
FROM nginx:alpine AS frontend
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/frontend/browser /usr/share/nginx/html
