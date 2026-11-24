FROM golang:1.26.11-alpine AS builder
WORKDIR /app
COPY go.mod go.sum* ./
RUN go mod download || true
COPY *.go ./
RUN go build -o media-service .

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/media-service .
EXPOSE 8088
ENTRYPOINT ["./media-service"]
