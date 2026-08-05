package main

import (
	"sync"
	"time"
)

// RuntimeState holds live status updated by the heartbeat loop.
// All fields are protected by mu.
type RuntimeState struct {
	mu sync.RWMutex

	HeartbeatOK   bool
	LastHeartbeat *time.Time
	LastError     string
	ModelVersion  int
	Cameras       []CameraStatus
	EventDelivery EventDeliveryStatus
	Deployments   []DeploymentStatus
	IngestCameras []IngestCameraStatus
}

// DeploymentStatus is the operator-visible view of one supervised Workflow
// deployment process — no payload, no secrets, no config.
type DeploymentStatus struct {
	ID       string `json:"id"`
	Status   string `json:"status"`
	Restarts int    `json:"restarts"`
	LastErr  string `json:"last_error,omitempty"`
}

func (s *RuntimeState) SetDeployments(deployments []DeploymentStatus) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.Deployments = deployments
}

func (s *RuntimeState) SetIngestCameras(cameras []IngestCameraStatus) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.IngestCameras = cameras
}

// global singleton
var gState = &RuntimeState{}

func (s *RuntimeState) SetOK(modelVersion int, cameras []CameraStatus) {
	now := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.HeartbeatOK = true
	s.LastHeartbeat = &now
	s.LastError = ""
	s.ModelVersion = modelVersion
	s.Cameras = cameras
}

func (s *RuntimeState) SetError(err string) {
	now := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.HeartbeatOK = false
	s.LastHeartbeat = &now
	s.LastError = err
}

type StatusSnapshot struct {
	HeartbeatOK   bool                `json:"heartbeat_ok"`
	LastHeartbeat *time.Time          `json:"last_heartbeat,omitempty"`
	LastError     string              `json:"last_error,omitempty"`
	ModelVersion  int                 `json:"model_version"`
	Cameras       []CameraStatus       `json:"cameras"`
	EventDelivery EventDeliveryStatus  `json:"event_delivery"`
	Deployments   []DeploymentStatus   `json:"deployments"`
	IngestCameras []IngestCameraStatus `json:"ingest_cameras,omitempty"`
}

type EventDeliveryStatus struct {
	SpoolDepth       int        `json:"spool_depth"`
	SpoolBytes       int64      `json:"spool_bytes"`
	Retrying         int        `json:"retrying"`
	OldestOccurredAt *time.Time `json:"oldest_occurred_at,omitempty"`
	LastAckAt        *time.Time `json:"last_ack_at,omitempty"`
	LastError        string     `json:"last_error,omitempty"`
}

func (s *RuntimeState) SetEventDelivery(status EventDeliveryStatus) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if status.LastAckAt == nil {
		status.LastAckAt = s.EventDelivery.LastAckAt
	}
	s.EventDelivery = status
}

func (s *RuntimeState) Snapshot() StatusSnapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	cams := make([]CameraStatus, len(s.Cameras))
	copy(cams, s.Cameras)
	return StatusSnapshot{
		HeartbeatOK:   s.HeartbeatOK,
		LastHeartbeat: s.LastHeartbeat,
		LastError:     s.LastError,
		ModelVersion:  s.ModelVersion,
		Cameras:       cams,
		EventDelivery: s.EventDelivery,
		Deployments:   append([]DeploymentStatus{}, s.Deployments...),
		IngestCameras: append([]IngestCameraStatus{}, s.IngestCameras...),
	}
}
