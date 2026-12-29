FROM golang:1.26.11-alpine AS builder
WORKDIR /src
COPY services/platform/go.mod services/platform/go.sum ./services/platform/
COPY services/notification-service/go.mod services/notification-service/go.sum ./services/notification-service/
WORKDIR /src/services/notification-service
ENV GOWORK=off
RUN go mod download || (sleep 2 && GODEBUG=http2client=0 go mod download)
COPY services/platform /src/services/platform
COPY services/notification-service/ ./
RUN --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /service .

FROM alpine:3.23
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates && adduser -D -u 10001 service
USER service
COPY --from=builder /service /service
ENV GOMEMLIMIT=256MiB GOGC=60
ENTRYPOINT ["/service"]
