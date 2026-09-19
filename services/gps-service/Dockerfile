FROM golang:alpine AS builder
WORKDIR /app
COPY go.mod go.sum* ./
RUN go mod download || true
COPY *.go ./
RUN go build -o gps-service .

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/gps-service .
EXPOSE 8083
ENTRYPOINT ["./gps-service"]
