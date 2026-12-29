FROM golang:1.26-alpine AS build
ARG SERVICE
ENV GOWORK=off CGO_ENABLED=0
WORKDIR /src/services/${SERVICE}/go
COPY services/platform /src/services/platform
COPY services/${SERVICE}/go/go.mod services/${SERVICE}/go/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY services/${SERVICE}/go/ ./
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go build -mod=readonly -trimpath -tags=nomsgpack,timetzdata -ldflags="-s -w" -o /service .

FROM alpine:3.23
COPY --from=build /service /service
USER 65532:65532
ENTRYPOINT ["/service"]
