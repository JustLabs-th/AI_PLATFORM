package http

import (
	"bytes"
	"mime/multipart"
	stdhttp "net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestParseLimitedMultipartRejectsOversizedBody(t *testing.T) {
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	part, err := w.CreateFormFile("file", "large.bin")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(bytes.Repeat([]byte("x"), int(multipartOverheadBytes+2048))); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest(stdhttp.MethodPost, "/upload", &body)
	req.Header.Set("Content-Type", w.FormDataContentType())
	recorder := httptest.NewRecorder()
	cleanup, ok := parseLimitedMultipart(recorder, req, 512)
	defer cleanup()
	if ok {
		t.Fatal("oversized multipart body was accepted")
	}
	if recorder.Code != stdhttp.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d, want %d; body=%s", recorder.Code, stdhttp.StatusRequestEntityTooLarge, recorder.Body.String())
	}
	if !strings.Contains(recorder.Body.String(), "request body too large") {
		t.Fatalf("unexpected response body: %s", recorder.Body.String())
	}
}

func TestParseLimitedMultipartAcceptsBodyWithinLimit(t *testing.T) {
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	part, err := w.CreateFormFile("file", "small.bin")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write([]byte("small")); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest(stdhttp.MethodPost, "/upload", &body)
	req.Header.Set("Content-Type", w.FormDataContentType())
	recorder := httptest.NewRecorder()
	cleanup, ok := parseLimitedMultipart(recorder, req, 1024)
	defer cleanup()
	if !ok {
		t.Fatalf("valid multipart body was rejected: %s", recorder.Body.String())
	}
}
