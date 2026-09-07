FROM golang:1.22-alpine AS builder
WORKDIR /app
COPY go.mod go.sum* ./
RUN go mod download || true
COPY main.go ./
RUN go build -o gps-service main.go

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/gps-service .
EXPOSE 8083
ENTRYPOINT ["./gps-service"]
