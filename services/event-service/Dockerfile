FROM golang:1.26.11-bookworm AS builder

WORKDIR /app
ENV GOTOOLCHAIN=auto

RUN apt-get update && apt-get install -y build-essential pkg-config librdkafka-dev

COPY go.mod go.sum ./
RUN go mod download || (sleep 2 && GODEBUG=http2client=0 go mod download)

COPY . .

RUN CGO_ENABLED=1 GOOS=linux go build -tags=nomsgpack -ldflags="-s -w" -o event-service ./cmd/server

FROM debian:bookworm-slim

WORKDIR /app
RUN apt-get update && apt-get install -y librdkafka1 ca-certificates && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/event-service .
COPY --from=builder /app/migrations ./migrations

EXPOSE 8090

CMD ["./event-service"]
