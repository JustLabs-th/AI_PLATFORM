package domain

import (
	"fmt"
	"time"
)

// RawJSON stores JSON from a DB JSONB column and serializes it as-is (not base64).
// Implements sql.Scanner so database/sql can populate it, and json.Marshaler
// so encoding/json outputs the raw JSON bytes instead of base64.
type RawJSON []byte

func (r RawJSON) MarshalJSON() ([]byte, error) {
	if r == nil {
		return []byte("null"), nil
	}
	return r, nil
}

func (r *RawJSON) Scan(src interface{}) error {
	switch v := src.(type) {
	case []byte:
		*r = make(RawJSON, len(v))
		copy(*r, v)
		return nil
	case string:
		*r = RawJSON(v)
		return nil
	case nil:
		*r = nil
		return nil
	default:
		return fmt.Errorf("RawJSON: cannot scan type %T", src)
	}
}

type Worker struct {
	ID            string     `db:"id"             json:"id"`
	WorkerKey     string     `db:"worker_key"     json:"worker_key"`
	WorkerType    string     `db:"worker_type"    json:"worker_type"` // training | export | verify
	Status        string     `db:"status"         json:"status"`      // idle | busy | offline
	LastHeartbeat *time.Time `db:"last_heartbeat" json:"last_heartbeat,omitempty"`
	CreatedAt     time.Time  `db:"created_at"     json:"created_at"`
}

type TrainingJob struct {
	ID          string     `db:"id"           json:"id"`
	ProjectID   string     `db:"project_id"   json:"project_id"`
	DatasetID   *string    `db:"dataset_id"   json:"dataset_id,omitempty"`
	WorkerID    *string    `db:"worker_id"    json:"worker_id,omitempty"`
	JobType     string     `db:"job_type"     json:"job_type"` // train_detect | export_onnx | train_verify
	Status      string     `db:"status"       json:"status"`   // queued | running | completed | failed
	Progress    int        `db:"progress"     json:"progress"`
	ProgressMsg *string    `db:"progress_msg" json:"progress_msg,omitempty"`
	Metrics     RawJSON    `db:"metrics"      json:"metrics,omitempty"`
	Payload     *[]byte    `db:"payload"      json:"payload,omitempty"`
	Result      *[]byte    `db:"result"       json:"result,omitempty"`
	Error       *string    `db:"error"        json:"error,omitempty"`
	CreatedBy   *string    `db:"created_by"   json:"created_by,omitempty"`
	CreatedAt   time.Time  `db:"created_at"   json:"created_at"`
	UpdatedAt   time.Time  `db:"updated_at"   json:"updated_at"`
	StartedAt   *time.Time `db:"started_at"   json:"started_at,omitempty"`
	CompletedAt *time.Time `db:"completed_at" json:"completed_at,omitempty"`
	// LeaseExpiresAt is when a claimed job is reclaimed unless its worker
	// renews it (heartbeat / progress). Nil while queued or terminal.
	LeaseExpiresAt *time.Time `db:"lease_expires_at" json:"lease_expires_at,omitempty"`
	// Attempts counts claims; a job is not requeued past MaxJobAttempts.
	Attempts int `db:"attempts" json:"attempts"`
	// ClaimRequestID is the worker's pull request id, so a retried pull
	// replays the jobs it already claimed instead of losing them.
	ClaimRequestID *string `db:"claim_request_id" json:"-"`
}

type ModelVersion struct {
	ID             string    `db:"id"             json:"id"`
	JobID          *string   `db:"job_id"         json:"job_id,omitempty"`
	ProjectID      string    `db:"project_id"     json:"project_id"`
	VersionNum     int       `db:"version_num"    json:"version_num"`
	Name           *string   `db:"name"           json:"name,omitempty"`
	StorageKey     *string   `db:"storage_key"    json:"storage_key,omitempty"`
	StorageBucket  *string   `db:"storage_bucket" json:"storage_bucket,omitempty"`
	OnnxKey        *string   `db:"onnx_key"       json:"onnx_key,omitempty"`
	Metrics        *[]byte   `db:"metrics"        json:"metrics,omitempty"`
	IsPretrained   bool      `db:"is_pretrained"  json:"is_pretrained"`
	TaskType       string    `db:"task_type"       json:"task_type"`
	OutputMetadata RawJSON   `db:"output_metadata" json:"output_metadata"`
	CreatedAt      time.Time `db:"created_at"     json:"created_at"`
}

type PretrainedModel struct {
	ID            string    `db:"id"             json:"id"`
	Name          string    `db:"name"           json:"name"`
	Description   string    `db:"description"    json:"description"`
	Category      string    `db:"category"       json:"category"`
	Labels        []string  `db:"-"              json:"labels"`
	Architecture  string    `db:"architecture"   json:"architecture"`
	Map50         float64   `db:"map50"          json:"map50"`
	Map5095       float64   `db:"map5095"        json:"map5095"`
	Precision     float64   `db:"precision_val"  json:"precision"`
	Recall        float64   `db:"recall_val"     json:"recall"`
	TrainedOn     string    `db:"trained_on"     json:"trained_on"`
	ImgSize       int       `db:"img_size"       json:"img_size"`
	StorageKey    string    `db:"storage_key"    json:"storage_key"`
	StorageBucket string    `db:"storage_bucket" json:"storage_bucket"`
	IsActive      bool      `db:"is_active"      json:"is_active"`
	CreatedAt     time.Time `db:"created_at"     json:"created_at"`
}

type JobMetricsEntry struct {
	JobID     string    `db:"job_id"     json:"job_id"`
	Epoch     int       `db:"epoch"      json:"epoch"`
	Metrics   RawJSON   `db:"metrics"    json:"metrics"`
	CreatedAt time.Time `db:"created_at" json:"created_at"`
}

const (
	JobStatusQueued     = "queued"
	JobStatusRunning    = "running"
	JobStatusCancelling = "cancelling"
	JobStatusCompleted  = "completed"
	JobStatusFailed     = "failed"
	JobStatusCancelled  = "cancelled"

	WorkerStatusIdle    = "idle"
	WorkerStatusBusy    = "busy"
	WorkerStatusOffline = "offline"
)
