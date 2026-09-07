FROM golang:1.22-alpine AS builder
WORKDIR /app
COPY go.mod go.sum* ./
RUN go mod download || true
COPY main.go ./
RUN go build -o websocket-service main.go

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/websocket-service .
EXPOSE 8084
ENTRYPOINT ["./websocket-service"]
