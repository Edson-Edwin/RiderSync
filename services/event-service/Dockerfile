FROM golang:1.26.11-alpine AS builder

WORKDIR /src/services/event-service
ENV GOTOOLCHAIN=auto

RUN apk add --no-cache build-base

COPY services/platform/go.mod services/platform/go.sum ../platform/
COPY services/event-service/go.mod services/event-service/go.sum ./
RUN go mod download || (sleep 2 && GODEBUG=http2client=0 go mod download)
COPY services/platform /src/services/platform

COPY services/event-service .

# Confluent's Go client bundles a musl build of librdkafka.
RUN --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=1 GOOS=linux go build -trimpath -tags=nomsgpack,musl -ldflags="-s -w" -o event-service ./cmd/server

FROM alpine:3.24

WORKDIR /app
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates

COPY --from=builder /src/services/event-service/event-service .
USER 10001:10001

EXPOSE 8090

CMD ["./event-service"]
