package http

import (
	"ai-service/internal/domain"
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

const artifactURLTTL = 3600 // One hour to begin model/video/wheel downloads.

type artifactSigner interface {
	PresignedGetURL(context.Context, string, string, int) (string, error)
}

// Call only after authorizing the job. Never persist signed URLs: old clients
// keep the same result fields, and every authorized read refreshes expiration.
func refreshJobArtifactURLs(ctx context.Context, signer artifactSigner, bucket string, job *domain.TrainingJob) error {
	if job.JobType != "predict_video" {
		return nil
	}
	refresh := func(raw []byte) ([]byte, error) {
		if len(raw) == 0 {
			return raw, nil
		}
		var result map[string]any
		if err := json.Unmarshal(raw, &result); err != nil {
			return nil, fmt.Errorf("invalid video result")
		}
		delete(result, "annotatedVideoUrl")
		if key, ok := result["annotatedVideoKey"].(string); ok && key != "" {
			if !strings.HasPrefix(key, "models/"+job.ID+"/") {
				return nil, fmt.Errorf("video artifact does not belong to job")
			}
			u, err := signer.PresignedGetURL(ctx, bucket, key, artifactURLTTL)
			if err != nil {
				return nil, fmt.Errorf("cannot sign video result")
			}
			result["annotatedVideoUrl"] = u
		}
		return json.Marshal(result)
	}
	metrics, err := refresh(job.Metrics)
	if err != nil {
		return err
	}
	job.Metrics = metrics
	if job.Result != nil {
		result, err := refresh(*job.Result)
		if err != nil {
			return err
		}
		job.Result = &result
	}
	return nil
}
