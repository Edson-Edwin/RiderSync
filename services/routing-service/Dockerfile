FROM golang:alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN go build -o routing-service main.go

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/routing-service .
EXPOSE 8087
ENTRYPOINT ["./routing-service"]
