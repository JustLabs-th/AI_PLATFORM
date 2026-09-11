package http

import (
	"errors"
	"net/http"
)

const (
	multipartMemoryBytes   int64 = 8 << 20
	multipartOverheadBytes int64 = 1 << 20

	maxImageUploadBytes    int64 = 32 << 20
	maxArtifactUploadBytes int64 = 500 << 20
	maxPackageUploadBytes  int64 = 200 << 20
	maxVideoUploadBytes    int64 = 2 << 30
	maxZipUploadBytes      int64 = 2 << 30
)

// parseLimitedMultipart enforces a real request-body limit before parsing.
// ParseMultipartForm's argument only controls the in-memory portion; it is
// not a request limit and spills larger parts to temporary files.
func parseLimitedMultipart(w http.ResponseWriter, r *http.Request, maxFileBytes int64) (func(), bool) {
	r.Body = http.MaxBytesReader(w, r.Body, maxFileBytes+multipartOverheadBytes)
	if err := r.ParseMultipartForm(multipartMemoryBytes); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			http.Error(w, `{"error":"request body too large"}`, http.StatusRequestEntityTooLarge)
		} else {
			http.Error(w, `{"error":"invalid multipart form"}`, http.StatusBadRequest)
		}
		return func() {}, false
	}
	return func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}, true
}
