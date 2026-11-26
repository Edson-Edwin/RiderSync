FROM golang:1.26.11-alpine AS builder
WORKDIR /src/services/media-service
COPY services/platform ../platform
COPY services/media-service/go.mod services/media-service/go.sum ./
RUN go mod download
COPY services/media-service/*.go ./
RUN go build -o media-service .

FROM alpine:3.24
RUN apk upgrade --no-cache && apk add --no-cache imagemagick imagemagick-webp imagemagick-jpeg
WORKDIR /app
COPY --from=builder /src/services/media-service/media-service .
EXPOSE 8088
ENTRYPOINT ["./media-service"]
