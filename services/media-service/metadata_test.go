package main

import (
	"bytes"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestLegacyAndNewPhotosRemoveMetadataAndApplyOrientation(t *testing.T) {
	for _, ext := range []string{"jpg", "png", "webp"} {
		t.Run(ext, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("MEDIA_DIR", dir)
			data, err := os.ReadFile(filepath.Join("testdata", "orientation-private."+ext))
			if err != nil || !bytes.Contains(data, []byte("ridersync-test-tag")) {
				t.Fatal("invalid tagged fixture")
			}
			name := strings.Repeat("1", 32) + "." + ext
			if err = os.WriteFile(filepath.Join(dir, name), data, 0600); err != nil {
				t.Fatal(err)
			}
			result := httptest.NewRecorder()
			handleFile(result, httptest.NewRequest("GET", "/api/v1/media/files/"+name, nil))
			if result.Code != 200 || bytes.Contains(result.Body.Bytes(), []byte("ridersync-test-tag")) {
				t.Fatalf("tag survived or file unreadable: %d", result.Code)
			}
			// identify reads dimensions for all three public formats, including WebP.
			command := exec.Command("identify", "-format", "%wx%h", filepath.Join(dir, "public-v2", name))
			size, err := command.Output()
			if err != nil || string(size) != "5x3" {
				t.Fatalf("orientation lost: %q, %v", size, err)
			}
		})
	}
}
