package domain

import (
	"encoding/json"
	"time"
)

const (
	LiveSignalOffer   = "offer"
	LiveSignalAnswer  = "answer"
	LiveSignalICE     = "ice"
	LiveSignalOverlay = "overlay"

	LiveSignalTargetEdge    = "edge"
	LiveSignalTargetBrowser = "browser"
)

// LiveSignal is one ephemeral WebRTC signaling message. It exists only in
// LivePreviewHub memory for the lifetime of a live session; media never uses
// this path and SDP/candidates are never persisted or logged.
type LiveSignal struct {
	Sequence  uint64          `json:"sequence"`
	Kind      string          `json:"kind"`
	SDP       string          `json:"sdp,omitempty"`
	Candidate string          `json:"candidate,omitempty"`
	MLine     int             `json:"mline,omitempty"`
	Metadata  json.RawMessage `json:"metadata,omitempty"`
	CreatedAt time.Time       `json:"-"`
}
