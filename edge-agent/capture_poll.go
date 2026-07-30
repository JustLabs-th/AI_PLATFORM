package main

import (
	"context"
	"fmt"
	"log"
	"time"
)

// RunCapturePoll continuously long-polls ai-service for a pending camera
// capture request, fulfills it locally via ffmpeg, and reports the result.
// Mirrors RunHeartbeat's shape but is cancellable via ctx so shutdown doesn't
// leave an in-flight capture or a leaked long-poll connection.
func RunCapturePoll(ctx context.Context, client *Client) {
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}

		cfg := gConfig.Load()
		if cfg.ServerURL == "" || cfg.APIToken == "" {
			// Not configured yet — avoid a tight retry loop.
			if !sleepCtx(ctx, cfg.HeartbeatDuration) {
				return
			}
			continue
		}
		client.SetBase(cfg.ServerURL)

		req, err := client.PollCaptureRequest(ctx, cfg)
		if err != nil {
			log.Printf("[capture] poll error: %v", err)
			if !sleepCtx(ctx, cfg.HeartbeatDuration) {
				return
			}
			continue
		}
		if req == nil {
			// Server already blocked for the long-poll window; loop again
			// immediately.
			continue
		}

		handleCaptureRequest(ctx, client, cfg, req)
	}
}

func handleCaptureRequest(ctx context.Context, client *Client, cfg *Config, req *CaptureRequestDTO) {
	var rtspURL string
	for _, cam := range cfg.Cameras {
		if cam.Key == req.CameraKey {
			rtspURL = cam.RtspURL
			break
		}
	}
	if rtspURL == "" {
		reportCaptureFailure(client, cfg, req.ID, "camera_unreachable", "camera not found in local config")
		return
	}

	log.Printf("[capture] fulfilling %s request %s for camera %s", req.Kind, req.ID, req.CameraKey)
	data, err := CaptureFrame(rtspURL, req.CameraKey)
	if err != nil {
		log.Printf("[capture] request %s failed: %v", req.ID, err)
		reportCaptureFailure(client, cfg, req.ID, "ffmpeg_failed", "capture failed")
		return
	}

	switch req.Kind {
	case "dataset_capture":
		if req.DatasetID == nil {
			reportCaptureFailure(client, cfg, req.ID, "upload_failed", "no dataset specified")
			return
		}
		filename := fmt.Sprintf("%s_capture.jpg", req.CameraKey)
		result, err := client.UploadImage(cfg, *req.DatasetID, filename, data)
		if err != nil {
			log.Printf("[capture] request %s upload failed: %v", req.ID, err)
			reportCaptureFailure(client, cfg, req.ID, "upload_failed", "failed to upload captured image")
			return
		}
		imageID, _ := result["id"].(string)
		if imageID == "" {
			reportCaptureFailure(client, cfg, req.ID, "upload_failed", "upload succeeded without an image id")
			return
		}
		if err := client.PostCaptureResult(cfg, req.ID, imageID); err != nil {
			log.Printf("[capture] request %s result report failed: %v", req.ID, err)
		}
	case "snapshot":
		if err := client.PostCaptureSnapshot(cfg, req.ID, data); err != nil {
			log.Printf("[capture] request %s snapshot report failed: %v", req.ID, err)
		}
	default:
		reportCaptureFailure(client, cfg, req.ID, "upload_failed", "unknown capture kind")
	}
}

func reportCaptureFailure(client *Client, cfg *Config, requestID, code, message string) {
	if err := client.PostCaptureFailure(cfg, requestID, code, message); err != nil {
		log.Printf("[capture] request %s failure report failed: %v", requestID, err)
	}
}

// sleepCtx waits for d or ctx cancellation, returning false if ctx was
// cancelled first.
func sleepCtx(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		d = time.Second
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}
