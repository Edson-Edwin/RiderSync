FROM golang:alpine AS builder
WORKDIR /app
COPY go.mod go.sum* ./
RUN go mod download || true
COPY . ./
RUN go build -o websocket-service .

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/websocket-service .
EXPOSE 8084
ENTRYPOINT ["./websocket-service"]
