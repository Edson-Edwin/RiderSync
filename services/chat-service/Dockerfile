FROM golang:alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN go build -o chat-service .

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/chat-service .
EXPOSE 8085
ENTRYPOINT ["./chat-service"]
