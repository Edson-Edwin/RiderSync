FROM golang:1.26.11-alpine AS builder
WORKDIR /src/services/media-service
COPY services/platform/go.mod services/platform/go.sum ../platform/
COPY services/media-service/go.mod services/media-service/go.sum ./
RUN go mod download || (sleep 2 && GODEBUG=http2client=0 go mod download)
COPY services/platform /src/services/platform
COPY services/media-service/*.go ./
RUN --mount=type=cache,target=/root/.cache/go-build go build -trimpath -ldflags="-s -w" -o media-service .

FROM alpine:3.24
RUN apk upgrade --no-cache && apk add --no-cache imagemagick imagemagick-webp imagemagick-jpeg
WORKDIR /app
COPY --from=builder /src/services/media-service/media-service .
EXPOSE 8088
ENTRYPOINT ["./media-service"]
