FROM golang:1.22-alpine AS builder
WORKDIR /app
COPY go.mod go.sum* ./
RUN go mod download || true
COPY main.go ./
RUN go build -o media-service main.go

FROM alpine:latest
WORKDIR /app
COPY --from=builder /app/media-service .
EXPOSE 8088
ENTRYPOINT ["./media-service"]
