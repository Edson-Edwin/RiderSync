package main

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

type uploadCountingReader struct {
	reader io.Reader
	read   int64
}

func (r *uploadCountingReader) Read(buffer []byte) (int, error) {
	n, err := r.reader.Read(buffer)
	r.read += int64(n)
	return n, err
}

type uploadEndlessReader struct{}

func (uploadEndlessReader) Read(buffer []byte) (int, error) {
	clear(buffer)
	return len(buffer), nil
}

type uploadDrainResponse struct {
	*httptest.ResponseRecorder
	t        *testing.T
	reader   *uploadCountingReader
	expected int64
}

func (w uploadDrainResponse) WriteHeader(status int) {
	if w.reader.read != w.expected {
		w.t.Errorf("response began after %d body bytes; need %d drained before response", w.reader.read, w.expected)
	}
	w.ResponseRecorder.WriteHeader(status)
}

func TestUnauthorizedUploadDrainsBodyBeforeReplying(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	dir := t.TempDir()
	t.Setenv("MEDIA_DIR", dir)
	for _, authorization := range []string{"", "Bearer invalid"} {
		t.Run(authorization, func(t *testing.T) {
			// Larger than net/http's automatic 256 KiB unread-body drain: this is
			// the case that previously reset nginx's in-flight upstream write.
			body := bytes.Repeat([]byte("x"), 1<<20)
			reader := &uploadCountingReader{reader: bytes.NewReader(body)}
			req := httptest.NewRequest(http.MethodPost, "/api/v1/media/upload", io.NopCloser(reader))
			req.Header.Set("Authorization", authorization)
			recorder := httptest.NewRecorder()
			writer := uploadDrainResponse{recorder, t, reader, int64(len(body))}
			mediaAPI{directory: dir}.handleUpload(writer, req)
			if recorder.Code != http.StatusUnauthorized {
				t.Fatalf("status = %d, want 401", recorder.Code)
			}
			files, err := os.ReadDir(dir)
			if err != nil || len(files) != 0 {
				t.Fatalf("unauthorized upload wrote files: %v, %v", files, err)
			}
		})
	}
}

func TestUnauthorizedUploadDrainIsSizeBounded(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	reader := &uploadCountingReader{reader: uploadEndlessReader{}}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/media/upload", io.NopCloser(reader))
	recorder := httptest.NewRecorder()
	mediaAPI{}.handleUpload(recorder, req)
	if recorder.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d, want 413", recorder.Code)
	}
	// MaxBytesReader probes at most one byte beyond the allowed request limit.
	if reader.read != int64(maxUploadBytes)+1 {
		t.Fatalf("drained %d bytes; expected exactly %d", reader.read, maxUploadBytes+1)
	}
}
