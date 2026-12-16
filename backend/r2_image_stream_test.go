package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// fakeR2 serves one object over the S3 API and counts the reads.
func fakeR2(t *testing.T, body []byte, contentType string) *int {
	t.Helper()
	gets := new(int)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*gets++
		w.Header().Set("Content-Type", contentType)
		w.Write(body)
	}))
	prevClient, prevBucket := r2Client, r2Bucket
	r2Client = s3.New(s3.Options{
		Region:       "auto",
		Credentials:  credentials.NewStaticCredentialsProvider("k", "s", ""),
		BaseEndpoint: aws.String(srv.URL),
		UsePathStyle: true,
	})
	r2Bucket = "bucket"
	t.Cleanup(func() {
		srv.Close()
		r2Client, r2Bucket = prevClient, prevBucket
	})
	return gets
}

func TestStreamR2ImageServesFromOwnAddress(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.Black)
	var buf bytes.Buffer
	png.Encode(&buf, img)
	gets := fakeR2(t, buf.Bytes(), "image/png")

	meta := &FileMetadata{ID: "f1", Hash: "aabbccdd", Type: "image"}
	req := httptest.NewRequest(http.MethodGet, "/api/channel/ch/files/f1", nil)
	rec := httptest.NewRecorder()
	streamR2Image(rec, req, meta, r2ObjectKey(meta.Hash), "ch")

	if rec.Code != http.StatusOK {
		t.Fatalf("status %d, want 200 (no redirect to the bucket)", rec.Code)
	}
	if loc := rec.Header().Get("Location"); loc != "" {
		t.Fatalf("redirected to %q", loc)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "image/png" {
		t.Fatalf("content-type %q", ct)
	}
	if !bytes.Equal(rec.Body.Bytes(), buf.Bytes()) {
		t.Fatalf("body differs from the stored object")
	}
	if et := rec.Header().Get("ETag"); et != `"aabbccdd"` {
		t.Fatalf("etag %q", et)
	}

	// A revalidation with the same ETag is answered without reading R2.
	req2 := httptest.NewRequest(http.MethodGet, "/api/channel/ch/files/f1", nil)
	req2.Header.Set("If-None-Match", `"aabbccdd"`)
	rec2 := httptest.NewRecorder()
	streamR2Image(rec2, req2, meta, r2ObjectKey(meta.Hash), "ch")
	if rec2.Code != http.StatusNotModified {
		t.Fatalf("revalidation status %d, want 304", rec2.Code)
	}
	if *gets != 1 {
		t.Fatalf("R2 read %d times, want 1", *gets)
	}
}

func TestStreamR2ImageNeverSendsSVGType(t *testing.T) {
	fakeR2(t, []byte("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), "image/svg+xml")
	meta := &FileMetadata{ID: "f2", Hash: "eeff0011", Type: "image"}
	rec := httptest.NewRecorder()
	streamR2Image(rec, httptest.NewRequest(http.MethodGet, "/", nil), meta, r2ObjectKey(meta.Hash), "ch")
	if ct := rec.Header().Get("Content-Type"); ct == "image/svg+xml" {
		t.Fatalf("served as svg")
	}
}
