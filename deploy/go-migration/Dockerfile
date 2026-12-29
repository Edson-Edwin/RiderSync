FROM golang:1.26.11-alpine AS build
ARG SERVICE
ENV GOWORK=off CGO_ENABLED=0
WORKDIR /src/services/${SERVICE}/go
COPY services/platform/go.mod services/platform/go.sum /src/services/platform/
COPY services/${SERVICE}/go/go.mod services/${SERVICE}/go/go.sum ./
RUN go mod download || (sleep 2 && GODEBUG=http2client=0 go mod download)
COPY services/platform /src/services/platform
COPY services/${SERVICE}/go/ ./
RUN --mount=type=cache,target=/root/.cache/go-build \
    go build -mod=readonly -trimpath -tags=nomsgpack,timetzdata -ldflags="-s -w" -o /service .

FROM alpine:3.23
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates
COPY --from=build /service /service
USER 65532:65532
ENTRYPOINT ["/service"]
