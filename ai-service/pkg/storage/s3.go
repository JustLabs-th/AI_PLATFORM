package storage

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

type S3 struct {
	client        *minio.Client
	presignClient *minio.Client
	bucket        string
}

func NewS3(endpoint, accessKey, secretKey, bucket string, useSSL bool) (*S3, error) {
	return NewS3WithPublicEndpoint(endpoint, accessKey, secretKey, bucket, useSSL, "")
}

// NewS3WithPublicEndpoint connects to MinIO using the internal endpoint (reachable
// from inside the Docker network) for regular operations, and uses publicEndpoint
// (if set) to build a second client used only for signing presigned URLs — so
// external clients (e.g. the GPU worker) get a host they can actually reach.
func NewS3WithPublicEndpoint(endpoint, accessKey, secretKey, bucket string, useSSL bool, publicEndpoint string) (*S3, error) {
	// Region is pinned explicitly (matches MinIO's default) so the SDK never
	// tries to auto-detect it via a network call — critical for presignClient,
	// whose endpoint is not reachable from inside the container.
	client, err := minio.New(endpoint, &minio.Options{
		Creds:  credentials.NewStaticV4(accessKey, secretKey, ""),
		Secure: useSSL,
		Region: "us-east-1",
	})
	if err != nil {
		return nil, fmt.Errorf("minio client: %w", err)
	}

	presignClient := client
	if publicEndpoint != "" && publicEndpoint != endpoint {
		publicHost, publicSSL, err := parsePublicEndpoint(publicEndpoint, useSSL)
		if err != nil {
			return nil, err
		}
		pc, err := minio.New(publicHost, &minio.Options{
			Creds:  credentials.NewStaticV4(accessKey, secretKey, ""),
			Secure: publicSSL,
			Region: "us-east-1",
		})
		if err != nil {
			return nil, fmt.Errorf("minio presign client: %w", err)
		}
		presignClient = pc
	}

	s := &S3{client: client, presignClient: presignClient, bucket: bucket}
	// Retry bucket init for up to 30s to survive slow MinIO startup.
	var lastErr error
	for i := 0; i < 6; i++ {
		if err := s.ensureBucket(context.Background()); err != nil {
			lastErr = err
			log.Printf("minio not ready, retrying in 5s (%d/6): %v", i+1, err)
			time.Sleep(5 * time.Second)
			continue
		}
		return s, nil
	}
	return nil, fmt.Errorf("ensure bucket after retries: %w", lastErr)
}

func (s *S3) ensureBucket(ctx context.Context) error {
	exists, err := s.client.BucketExists(ctx, s.bucket)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}
	return s.client.MakeBucket(ctx, s.bucket, minio.MakeBucketOptions{})
}

func (s *S3) Upload(ctx context.Context, key, contentType string, size int64, r io.Reader) error {
	_, err := s.client.PutObject(ctx, s.bucket, key, r, size, minio.PutObjectOptions{
		ContentType: contentType,
	})
	return err
}

// Stream fetches the object and writes it to w with proper Content-Type header.
func (s *S3) Stream(ctx context.Context, key string, w http.ResponseWriter) error {
	obj, err := s.client.GetObject(ctx, s.bucket, key, minio.GetObjectOptions{})
	if err != nil {
		return err
	}
	defer obj.Close()

	stat, err := obj.Stat()
	if err != nil {
		return err
	}
	if stat.ContentType != "" {
		w.Header().Set("Content-Type", stat.ContentType)
	}
	w.Header().Set("Cache-Control", "private, no-store")
	_, err = io.Copy(w, obj)
	return err
}

// Copy duplicates an object server-side (the bytes never pass through this process).
// Source and destination may be in different buckets of the same server.
func (s *S3) Copy(ctx context.Context, srcBucket, srcKey, dstBucket, dstKey string) error {
	_, err := s.client.CopyObject(ctx,
		minio.CopyDestOptions{Bucket: dstBucket, Object: dstKey},
		minio.CopySrcOptions{Bucket: srcBucket, Object: srcKey})
	return err
}

func (s *S3) Delete(ctx context.Context, key string) error {
	return s.client.RemoveObject(ctx, s.bucket, key, minio.RemoveObjectOptions{})
}

// PutObject uploads raw bytes to the given bucket/key.
func (s *S3) PutObject(ctx context.Context, bucket, key string, data []byte, contentType string) error {
	r := bytes.NewReader(data)
	_, err := s.client.PutObject(ctx, bucket, key, r, int64(len(data)), minio.PutObjectOptions{
		ContentType: contentType,
	})
	return err
}

// PresignedGetURL returns a time-limited URL to download the object.
// The separate signing client preserves the configured external host and scheme.
func (s *S3) PresignedGetURL(ctx context.Context, bucket, key string, ttlSeconds int) (string, error) {
	u, err := s.presignClient.PresignedGetObject(ctx, bucket, key, time.Duration(ttlSeconds)*time.Second, nil)
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

// Accept the legacy host:port form or a public HTTP(S) origin. A path prefix
// cannot be rewritten after signing: it is part of the S3 signature.
func parsePublicEndpoint(endpoint string, defaultSSL bool) (string, bool, error) {
	if !strings.Contains(endpoint, "://") {
		return endpoint, defaultSSL, nil
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Host == "" || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") ||
		(u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return "", false, fmt.Errorf("S3 public endpoint must be an HTTP(S) origin without credentials, path, query or fragment")
	}
	return u.Host, u.Scheme == "https", nil
}
