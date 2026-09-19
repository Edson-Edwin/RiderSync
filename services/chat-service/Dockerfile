FROM golang:1.23-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN go build -o chat-service main.go

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/chat-service .
EXPOSE 8085
ENTRYPOINT ["./chat-service"]
