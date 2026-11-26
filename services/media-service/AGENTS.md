# Media service

Run commands in `services/media-service`. `main.go` handles authenticated multipart uploads and public file reads. `auth.go` checks bearer identity. `MEDIA_DIR` controls the storage directory, and `MEDIA_PUBLIC_BASE_URL` controls the URL returned to clients.

- The upload contract accepts JPEG, PNG and WebP images up to 5 MiB. Inspect content bytes, bound both the file and multipart body, and keep cleanup on failed or oversized writes.
- Keep server-generated filenames and constrained file lookup. Objects served by the public file route have long-lived immutable caching. Use a separately authorized storage path for private rider or dispute records.
- Preserve bounded request draining on authentication rejection. An early close with a large unread body can turn the intended response into a proxy error.

```sh
GOWORK=off go test -tags=nomsgpack -run 'TestUploadAndRetrieveImage|TestUnauthorizedUpload' .
```

Run `GOWORK=off go test -race -tags=nomsgpack ./...` for the service suite. These upload tests use temporary files and local handlers or loopback servers.
