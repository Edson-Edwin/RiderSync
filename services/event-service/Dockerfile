FROM golang:1.26.11-alpine AS builder

WORKDIR /app
ENV GOTOOLCHAIN=auto

RUN apk add --no-cache build-base

COPY go.mod go.sum ./
RUN go mod download || (sleep 2 && GODEBUG=http2client=0 go mod download)

COPY . .

# Confluent's Go client bundles a musl build of librdkafka.
RUN CGO_ENABLED=1 GOOS=linux go build -tags=nomsgpack,musl -ldflags="-s -w" -o event-service ./cmd/server

FROM alpine:3.24

WORKDIR /app
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates

COPY --from=builder /app/event-service .
COPY --from=builder /app/migrations ./migrations

EXPOSE 8090

CMD ["./event-service"]
