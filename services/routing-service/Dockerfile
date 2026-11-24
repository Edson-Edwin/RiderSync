FROM golang:1.26.11-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN go build -o routing-service .

FROM alpine:3.24
RUN apk upgrade --no-cache
WORKDIR /app
COPY --from=builder /app/routing-service .
EXPOSE 8087
ENTRYPOINT ["./routing-service"]
