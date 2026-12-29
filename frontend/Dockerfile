# Stage 1: Build React static assets
FROM node:22-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
ARG VITE_ANDROID_INSTALL_URL
ARG VITE_IOS_INSTALL_URL
RUN npm run build

# Stage 2: Serve static files with Nginx
FROM nginx:1.30.8-alpine-slim
RUN apk upgrade --no-cache
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
