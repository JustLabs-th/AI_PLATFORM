package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os/exec"
	"strconv"
	"time"
)

// The semaphore created in RunLivePreviewPoll bounds concurrent preview
// sessions using LIVE_PREVIEW_MAX_SESSIONS_PER_EDGE (default 4).
// maxLiveFrameBytes bounds the in-memory buffer while scanning ffmpeg's
// MJPEG stdout for a JPEG frame boundary — guards against a corrupt stream
// that never produces an EOI marker consuming unbounded memory.
const maxLiveFrameBytes = 4 << 20

// RunLivePreviewPoll continuously long-polls ai-service for a pending
// live-preview session, then supervises one persistent FFmpeg process per
// session, uploading frames as they're produced. Cancellable via ctx so
// shutdown kills any in-flight FFmpeg process.
func RunLivePreviewPoll(ctx context.Context, client *Client) {
	limit := gConfig.Load().LivePreviewMaxSessions
	sem := make(chan struct{}, limit)

	for {
		select {
		case <-ctx.Done():
			return
		default:
		}

		cfg := gConfig.Load()
		if cfg.ServerURL == "" || cfg.APIToken == "" {
			if !sleepCtx(ctx, cfg.HeartbeatDuration) {
				return
			}
			continue
		}
		client.SetBase(cfg.ServerURL)

		session, err := client.PollLiveSession(ctx, cfg)
		if err != nil {
			log.Printf("[live-preview] poll error: %v", err)
			if !sleepCtx(ctx, cfg.HeartbeatDuration) {
				return
			}
			continue
		}
		if session == nil {
			continue // server already blocked for the long-poll window
		}

		select {
		case sem <- struct{}{}:
			go func(s *LiveSessionDTO) {
				defer func() { <-sem }()
				runLiveSession(ctx, client, s)
			}(session)
		default:
			log.Printf("[live-preview] rejecting session %s: at max concurrent sessions (%d)", session.ID, limit)
			reportLiveFailure(client, gConfig.Load(), session.ID, "ffmpeg_failed", "edge is already streaming the maximum number of sessions")
		}
	}
}

func runLiveSession(parentCtx context.Context, client *Client, session *LiveSessionDTO) {
	cfg := gConfig.Load()
	if !cameraKeyKnown(cfg, session.CameraKey) {
		reportLiveFailure(client, cfg, session.ID, "camera_unreachable", "camera not found in local config")
		return
	}

	// Hard safety-net cap so a lost connection or backend restart can never
	// leave an FFmpeg process running forever — the backend's own session
	// expiry (plan.md's idle/hard timeout) is the primary control; this is
	// only a local backstop.
	ctx, cancel := context.WithTimeout(parentCtx, 20*time.Minute)
	defer cancel()
	if cfg.SingleIngestV2 {
		runWebRTCLiveSession(ctx, client, cfg, session)
		return
	}

	if err := client.PostLiveSessionState(cfg, session.ID, "active", "", ""); err != nil {
		log.Printf("[live-preview] session %s: failed to report active: %v", session.ID, err)
	}

	rtspURL := lookupCameraURL(cfg, session.CameraKey)
	args := liveFFmpegArgs(rtspURL, session.FPS, session.MaxWidth, session.JPEGQuality)
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		reportLiveFailure(client, cfg, session.ID, "ffmpeg_failed", "capture failed")
		return
	}
	if err := cmd.Start(); err != nil {
		reportLiveFailure(client, cfg, session.ID, "ffmpeg_failed", "capture failed")
		return
	}
	log.Printf("[live-preview] session %s: streaming camera %s", session.ID, session.CameraKey)
	defer func() {
		cancel() // ensure ffmpeg is killed even on an early return
		_ = cmd.Wait()
	}()

	frameCh := make(chan []byte, 1)
	go func() {
		defer close(frameCh)
		_ = readMJPEGFrames(ctx, stdout, maxLiveFrameBytes, func(data []byte) bool {
			pushLatestFrame(frameCh, data)
			return true
		})
	}()

	var seq uint64
	consecutiveFailures := 0
	for data := range frameCh {
		if !cameraKeyKnown(gConfig.Load(), session.CameraKey) {
			reportLiveFailure(client, cfg, session.ID, "camera_unreachable", "camera removed from local config")
			return
		}
		seq++
		cont, err := client.PostLiveSessionFrame(ctx, cfg, session.ID, seq, data)
		if err != nil {
			consecutiveFailures++
			log.Printf("[live-preview] session %s: frame upload failed (%d consecutive): %v", session.ID, consecutiveFailures, err)
			if consecutiveFailures >= 5 {
				reportLiveFailure(client, cfg, session.ID, "ffmpeg_failed", "too many consecutive upload failures")
				return
			}
			continue
		}
		consecutiveFailures = 0
		if !cont {
			log.Printf("[live-preview] session %s: server reported session ended, stopping", session.ID)
			return
		}
	}

	// frameCh closed: ffmpeg's stdout ended. If we didn't cancel the
	// context ourselves, ffmpeg exited/errored on its own.
	if ctx.Err() == nil {
		reportLiveFailure(client, cfg, session.ID, "camera_unreachable", "camera stream ended unexpectedly")
	}
}

type liveSignalPollResult struct {
	signals []LiveSignalDTO
	status  string
	err     error
}

func runWebRTCLiveSession(ctx context.Context, client *Client, cfg *Config, session *LiveSessionDTO) {
	if gIngestManager == nil {
		reportLiveFailure(client, cfg, session.ID, "webrtc_failed", "shared ingest runtime is unavailable")
		return
	}
	cam := lookupCamera(cfg, session.CameraKey)
	if cam == nil {
		reportLiveFailure(client, cfg, session.ID, "camera_unreachable", "camera not found in local config")
		return
	}
	var nativeSignals <-chan ingestStatusLine
	var err error
	if cam.sourceType() == "gige_mvs" && cam.GigE != nil {
		// A GigE camera has no RTSP URL. Route the server-initiated session to
		// the native MVS source, exactly like the Edge-local preview page does.
		nativeSignals, err = gIngestManager.StartMVSPreviewMode(ctx, session.ID, *cam.GigE, session.Mode, session.DeploymentID)
	} else {
		nativeSignals, err = gIngestManager.StartPreviewMode(ctx, session.ID, session.CameraKey, session.Mode, session.DeploymentID)
	}
	if err != nil {
		reportLiveFailure(client, cfg, session.ID, "camera_unreachable", err.Error())
		return
	}
	// Every way out of this relay records why, so a session that ends
	// unexpectedly (browser "ICE failed", stuck streams) can be traced.
	started := time.Now()
	exitReason := "unknown"
	log.Printf("[live-preview] session %s: relay started camera=%s mode=%s", session.ID, session.CameraKey, session.Mode)
	defer func() {
		stopCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		stopErr := gIngestManager.StopPreview(stopCtx, session.ID)
		stopResult := "stop_preview sent"
		if stopErr != nil {
			stopResult = "stop_preview NOT delivered: " + stopErr.Error()
		}
		log.Printf("[live-preview] session %s: relay ended after %s — reason: %s; %s",
			session.ID, time.Since(started).Round(time.Second), exitReason, stopResult)
	}()

	polls := make(chan liveSignalPollResult, 1)
	go func() {
		var after uint64
		for ctx.Err() == nil {
			signals, status, err := client.PollLiveSignals(ctx, cfg, session.ID, after)
			if len(signals) > 0 {
				after = signals[len(signals)-1].Sequence
			}
			if status != "" && status != "pending" && status != "active" {
				log.Printf("[live-preview] session %s: backend status %s", session.ID, status)
			}
			select {
			case polls <- liveSignalPollResult{signals: signals, status: status, err: err}:
			case <-ctx.Done():
				return
			}
			if status == "failed" || status == "stopped" || status == "expired" {
				return
			}
			if err != nil && !sleepCtx(ctx, time.Second) {
				return
			}
		}
	}()

	reportedActive := false
	consecutivePollFailures := 0
	for {
		select {
		case <-ctx.Done():
			exitReason = "context ended: " + ctx.Err().Error()
			return
		case result := <-polls:
			if result.err != nil {
				consecutivePollFailures++
				log.Printf("[live-preview] session %s: signal poll error %d/5: %v", session.ID, consecutivePollFailures, result.err)
				if consecutivePollFailures >= 5 {
					exitReason = "5 consecutive signal poll errors"
					reportLiveFailure(client, cfg, session.ID, "webrtc_failed", "signaling relay is unavailable")
					return
				}
				continue
			}
			consecutivePollFailures = 0
			if result.status == "failed" || result.status == "stopped" || result.status == "expired" {
				exitReason = "backend session status " + result.status
				return
			}
			for _, signal := range result.signals {
				switch signal.Kind {
				case "answer":
					if err := gIngestManager.SendPreviewAnswer(ctx, session.ID, signal.SDP); err != nil {
						exitReason = "could not forward browser answer: " + err.Error()
						reportLiveFailure(client, cfg, session.ID, "webrtc_failed", "could not apply browser answer")
						return
					}
				case "ice":
					if err := gIngestManager.SendPreviewICE(ctx, session.ID, signal.Candidate, signal.MLine); err != nil {
						exitReason = "could not forward browser ICE candidate: " + err.Error()
						return
					}
				}
			}
		case signal, ok := <-nativeSignals:
			if !ok {
				exitReason = "native signal channel closed"
				reportLiveFailure(client, cfg, session.ID, "webrtc_failed", "shared ingest preview ended unexpectedly")
				return
			}
			switch signal.Type {
			case "preview_offer":
				err = postLiveSignalWithRetry(ctx, client, cfg, session.ID, LiveSignalDTO{Kind: "offer", SDP: signal.SDP})
			case "preview_ice":
				err = postLiveSignalWithRetry(ctx, client, cfg, session.ID, LiveSignalDTO{Kind: "ice", Candidate: signal.Candidate, MLine: signal.MLine})
			case "preview_overlay":
				err = postLiveSignalWithRetry(ctx, client, cfg, session.ID, LiveSignalDTO{Kind: "overlay", Metadata: signal.Metadata})
			case "preview_state":
				log.Printf("[live-preview] session %s: native state %s %s", session.ID, signal.State, signal.Reason)
				switch signal.State {
				case "streaming":
					if !reportedActive {
						err = client.PostLiveSessionState(cfg, session.ID, "active", "", "")
						reportedActive = err == nil
					}
				case "failed":
					exitReason = "native reported failed: " + signal.Reason
					reportLiveFailure(client, cfg, session.ID, "webrtc_failed", signal.Reason)
					return
				case "closed":
					exitReason = "native reported closed: " + signal.Reason
					return
				}
			}
			if err != nil {
				if liveSessionGone(err) {
					// The browser already closed the session; nothing failed here.
					exitReason = "session already closed by the browser (" + err.Error() + ")"
					return
				}
				exitReason = "could not relay native " + signal.Type + ": " + err.Error()
				reportLiveFailure(client, cfg, session.ID, "webrtc_failed", "could not relay native signaling message")
				return
			}
		}
	}
}

func postLiveSignalWithRetry(ctx context.Context, client *Client, cfg *Config, sessionID string, signal LiveSignalDTO) error {
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		if err = client.PostLiveSignal(cfg, sessionID, signal); err == nil || liveSessionGone(err) {
			return err
		}
		if attempt < 2 && !sleepCtx(ctx, time.Duration(attempt+1)*250*time.Millisecond) {
			return ctx.Err()
		}
	}
	return err
}

// liveSessionGone reports the backend answering that the session no longer
// exists or has already ended (404/410): retrying cannot succeed.
func liveSessionGone(err error) bool {
	var httpErr *HTTPError
	return errors.As(err, &httpErr) &&
		(httpErr.StatusCode == http.StatusNotFound || httpErr.StatusCode == http.StatusGone)
}

// pushLatestFrame sends data on ch, dropping any previously-buffered unsent
// frame first — this is what keeps a slow uploader from queuing up stale
// frames behind a full ch (capacity 1): the newest frame always wins.
func pushLatestFrame(ch chan []byte, data []byte) {
	select {
	case ch <- data:
		return
	default:
	}
	select {
	case <-ch:
	default:
	}
	select {
	case ch <- data:
	default:
	}
}

func cameraKeyKnown(cfg *Config, cameraKey string) bool {
	return lookupCamera(cfg, cameraKey) != nil
}

func lookupCameraURL(cfg *Config, cameraKey string) string {
	cam := lookupCamera(cfg, cameraKey)
	if cam != nil && cam.sourceType() == "rtsp" {
		return cam.RtspURL
	}
	return ""
}

func lookupCamera(cfg *Config, cameraKey string) *CameraConfig {
	if cfg == nil {
		return nil
	}
	for i := range cfg.Cameras {
		if cfg.Cameras[i].Key == cameraKey {
			return &cfg.Cameras[i]
		}
	}
	return nil
}

func reportLiveFailure(client *Client, cfg *Config, sessionID, code, message string) {
	if err := client.PostLiveSessionState(cfg, sessionID, "failed", code, message); err != nil {
		log.Printf("[live-preview] session %s: failure report failed: %v", sessionID, err)
	}
}

// liveFFmpegArgs builds the ffmpeg argument array for a persistent MJPEG
// stream: TCP transport with a connect/read timeout, frame-rate capped at
// fps, width capped at maxWidth (aspect ratio preserved, even height
// enforced), and MJPEG output piped to stdout at the requested quality
// (ffmpeg -q:v scale: 2=best .. 31=worst).
func liveFFmpegArgs(rtspURL string, fps, maxWidth, jpegQuality int) []string {
	filter := fmt.Sprintf("fps=%d,scale=min(iw\\,%d):-2", fps, maxWidth)
	return []string{
		"-y",
		// Some RTSP cameras emit non-monotonic/invalid PTS on their raw
		// stream. Without regenerating timestamps, the fps filter has
		// nothing valid to compute frame timing from and silently drops
		// every single frame (confirmed on-device: zero bytes of output
		// over a 6s capture until these flags were added).
		"-fflags", "+genpts",
		"-use_wallclock_as_timestamps", "1",
		"-rtsp_transport", "tcp",
		"-timeout", "10000000", // 10s connect/read timeout, in microseconds
		"-i", rtspURL,
		"-vf", filter,
		"-q:v", strconv.Itoa(jpegQuality),
		"-f", "mjpeg",
		"-",
	}
}

// readMJPEGFrames scans r for complete JPEG frames (SOI 0xFFD8 .. EOI
// 0xFFD9) and calls onFrame for each one found, until ctx is cancelled, r
// returns an error (ffmpeg exited), a frame exceeds maxFrameBytes (treated
// as corrupt — dropped, scanning resumes), or onFrame returns false.
func readMJPEGFrames(ctx context.Context, r io.Reader, maxFrameBytes int, onFrame func([]byte) bool) error {
	br := bufio.NewReaderSize(r, 64*1024)
	var buf bytes.Buffer
	inFrame := false

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}

		b, err := br.ReadByte()
		if err != nil {
			return err
		}

		if !inFrame {
			if b != 0xFF {
				continue
			}
			next, err := br.Peek(1)
			if err != nil || len(next) != 1 || next[0] != 0xD8 {
				continue
			}
			_, _ = br.ReadByte() // consume the 0xD8
			buf.Reset()
			buf.WriteByte(0xFF)
			buf.WriteByte(0xD8)
			inFrame = true
			continue
		}

		buf.WriteByte(b)
		if buf.Len() > maxFrameBytes {
			inFrame = false
			buf.Reset()
			continue
		}
		if buf.Len() >= 2 {
			tail := buf.Bytes()[buf.Len()-2:]
			if tail[0] == 0xFF && tail[1] == 0xD9 {
				frame := make([]byte, buf.Len())
				copy(frame, buf.Bytes())
				inFrame = false
				if !onFrame(frame) {
					return nil
				}
			}
		}
	}
}
