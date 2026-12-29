if ($backend = '') { return 404; }
if ($request_method = OPTIONS) { return 204; }
proxy_pass $backend$request_uri;
proxy_http_version 1.1;
proxy_set_header Host $proxy_host;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
proxy_set_header X-Forwarded-Proto https;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-User-ID '';
proxy_set_header X-Service-Token '';
proxy_ssl_server_name on;
proxy_ssl_name $backend_host;
proxy_ssl_verify on;
proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
proxy_ssl_verify_depth 4;
proxy_connect_timeout 10s;
proxy_send_timeout 30s;
proxy_next_upstream off;
proxy_buffering off;
proxy_cache off;
proxy_hide_header Access-Control-Allow-Origin;
proxy_hide_header Access-Control-Allow-Headers;
proxy_hide_header Access-Control-Allow-Methods;
proxy_hide_header Access-Control-Allow-Credentials;
proxy_hide_header Cache-Control;
