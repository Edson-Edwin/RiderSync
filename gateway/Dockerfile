FROM nginx:1.28-alpine
RUN apk add --no-cache ca-certificates
COPY ridersync-proxy.inc /etc/nginx/ridersync-proxy.inc
COPY nginx.render.conf /etc/nginx/nginx.conf
COPY templates/default.conf.template /etc/nginx/templates/default.conf.template
COPY docker-entrypoint.d/15-ridersync-config.sh /docker-entrypoint.d/15-ridersync-config.sh
RUN chmod +x /docker-entrypoint.d/15-ridersync-config.sh
ENV PORT=10000 PROXY_READ_TIMEOUT=240s NGINX_ENVSUBST_FILTER="^(PORT|AUTH_URL|RIDE_URL|RENTAL_URL|EVENT_URL|GPS_URL|REALTIME_URL|CHAT_URL|DNS_RESOLVER|PROXY_READ_TIMEOUT)$"
