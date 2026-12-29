package main

import (
	"bufio"
	"context"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Only public images belong here. Use the Storage API's create-only binary
// upload and anonymous public reads, never a user-supplied destination.
type objectStore struct {
	endpoint, bucket, key string
	client                http.Client
}

var bucketName = regexp.MustCompile("^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$")

func configuredStore() (*objectStore, error) {
	origin := strings.TrimSuffix(os.Getenv("MEDIA_SUPABASE_URL"), "/")
	bucket := os.Getenv("MEDIA_SUPABASE_BUCKET")
	key := os.Getenv("MEDIA_SUPABASE_SERVICE_KEY")
	if !strings.HasPrefix(origin, "https://") || !validOrigin(origin) || !bucketName.MatchString(bucket) ||
		key == "" || strings.ContainsAny(key, " \t\r\n") {
		return nil, errors.New("invalid Supabase media settings")
	}
	return &objectStore{
		endpoint: origin + "/storage/v1/object/", bucket: bucket, key: key,
		client: http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	}, nil
}

func (store *objectStore) upload(ctx context.Context, name, contentType string, source io.Reader, size int64) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, store.endpoint+store.bucket+"/"+name, io.LimitReader(source, size))
	if err != nil {
		return false
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("apikey", store.key)
	// Legacy service_role keys are JWTs. Modern secret keys only belong in apikey.
	if strings.HasPrefix(store.key, "eyJ") {
		req.Header.Set("Authorization", "Bearer "+store.key)
	}
	res, err := store.client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	_, err = io.Copy(io.Discard, io.LimitReader(res.Body, 4096))
	return err == nil && (res.StatusCode == http.StatusOK || res.StatusCode == http.StatusCreated)
}

func (store *objectStore) serve(w http.ResponseWriter, r *http.Request, name string) {
	unavailable := func() { http.Error(w, "Image storage unavailable", http.StatusBadGateway) }
	req, err := http.NewRequestWithContext(r.Context(), r.Method, store.endpoint+"public/"+store.bucket+"/"+name, nil)
	if err != nil {
		unavailable()
		return
	}
	req.Header.Set("Accept-Encoding", "identity")
	res, err := store.client.Do(req)
	if err != nil {
		unavailable()
		return
	}
	defer res.Body.Close()
	// Storage can return 400 for a missing public object.
	if res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusBadRequest {
		http.NotFound(w, r)
		return
	}
	contentType, _, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if res.StatusCode != http.StatusOK || err != nil || !strings.HasSuffix(name, "."+imageTypes[contentType]) ||
		res.ContentLength > maxImageBytes || res.ContentLength == 0 {
		unavailable()
		return
	}
	var reader io.Reader
	size := res.ContentLength
	if r.Method == http.MethodGet {
		stream := bufio.NewReader(res.Body)
		prefix, err := stream.Peek(512)
		if (err != nil && err != io.EOF) || http.DetectContentType(prefix) != contentType {
			unavailable()
			return
		}
		reader = stream
		if size < 0 {
			// A chunked response has no known bound. Validate it before publishing
			// immutable cache headers without retaining a 5 MiB buffer per client.
			f, err := os.CreateTemp("", "media-read-*")
			if err != nil {
				unavailable()
				return
			}
			defer os.Remove(f.Name())
			defer f.Close()
			size, err = io.Copy(f, io.LimitReader(stream, maxImageBytes+1))
			if err != nil || size > maxImageBytes {
				unavailable()
				return
			}
			reader = io.NewSectionReader(f, 0, size)
		}
	}
	imageHeaders(w)
	w.Header().Set("Content-Type", contentType)
	if size >= 0 {
		w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	}
	if reader != nil {
		_, _ = io.CopyN(w, reader, size)
	}
}
