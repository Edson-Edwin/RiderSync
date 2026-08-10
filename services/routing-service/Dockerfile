FROM golang:1.22-alpine AS builder
WORKDIR /app
COPY go.mod ./
COPY main.go ./
RUN go build -o routing-service main.go

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/routing-service .
EXPOSE 8087
ENTRYPOINT ["./routing-service"]
