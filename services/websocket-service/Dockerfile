FROM golang:1.26.11-alpine AS builder
WORKDIR /src
COPY services/platform ./services/platform
COPY services/websocket-service/go.mod services/websocket-service/go.sum ./services/websocket-service/
WORKDIR /src/services/websocket-service
ENV GOWORK=off
RUN go mod download || (sleep 2 && GODEBUG=http2client=0 go mod download)
COPY services/websocket-service/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /service .

FROM alpine:3.23
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates && adduser -D -u 10001 service
USER service
COPY --from=builder /service /service
ENV GOMEMLIMIT=256MiB GOGC=60
ENTRYPOINT ["/service"]
