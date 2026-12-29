# Stage 1: Build React static assets
FROM node:22-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_ANDROID_INSTALL_URL
ARG VITE_IOS_INSTALL_URL
ARG VITE_RIDE_MAP_READ_MODE
ARG VITE_RIDE_MAP_CONDITIONAL
ARG VITE_RIDE_MEMBER_VIEW
RUN npm run build

# Stage 2: Serve static files with Nginx
FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
