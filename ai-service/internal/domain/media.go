package domain

import (
	"encoding/json"
	"time"
)

type Dataset struct {
	ID          string    `db:"id"          json:"id"`
	ProjectID   string    `db:"project_id"  json:"project_id"`
	Name        string    `db:"name"        json:"name"`
	Description string    `db:"description" json:"description"`
	CreatedBy   *string   `db:"created_by"  json:"created_by,omitempty"`
	CreatedAt   time.Time `db:"created_at"  json:"created_at"`
	UpdatedAt   time.Time `db:"updated_at"  json:"updated_at"`
}

type Label struct {
	ID        string    `db:"id"         json:"id"`
	ProjectID string    `db:"project_id" json:"project_id"`
	Name      string    `db:"name"       json:"name"`
	Color     *string   `db:"color"      json:"color,omitempty"`
	CreatedAt time.Time `db:"created_at" json:"created_at"`
}

type Image struct {
	ID            string    `db:"id"             json:"id"`
	DatasetID     string    `db:"dataset_id"     json:"dataset_id"`
	StorageKey    string    `db:"storage_key"    json:"storage_key"`
	StorageBucket string    `db:"storage_bucket" json:"storage_bucket"`
	Filename      *string   `db:"filename"       json:"filename,omitempty"`
	ContentType   *string   `db:"content_type"   json:"content_type,omitempty"`
	Width         *int      `db:"width"          json:"width,omitempty"`
	Height        *int      `db:"height"         json:"height,omitempty"`
	SizeBytes     *int64    `db:"size_bytes"     json:"size_bytes,omitempty"`
	CreatedAt     time.Time `db:"created_at"     json:"created_at"`
}

type ImageWithCount struct {
	Image
	AnnotationCount int `db:"annotation_count" json:"annotation_count"`
}

// LabelCount is how many annotations in a dataset carry one label, and on how
// many distinct images. LabelID is nil for annotations without a label.
type LabelCount struct {
	LabelID    *string `db:"label_id"    json:"label_id"`
	LabelName  string  `db:"label_name"  json:"label_name"`
	Count      int     `db:"count"       json:"count"`
	ImageCount int     `db:"image_count" json:"image_count"`
}

// DatasetLabelStats summarizes labeling progress for one dataset.
type DatasetLabelStats struct {
	TotalImages   int          `json:"total_images"`
	LabeledImages int          `json:"labeled_images"`
	TotalObjects  int          `json:"total_objects"`
	Labels        []LabelCount `json:"labels"`
}

// BBox — normalized coordinates (0–1) relative to image dimensions.
type BBox struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

type Point struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// AnnotationRow is the raw DB scan target for annotations.
type AnnotationRow struct {
	ID           string    `db:"id"`
	ImageID      string    `db:"image_id"`
	LabelID      *string   `db:"label_id"`
	LabelName    *string   `db:"label_name"`
	BBoxBytes    []byte    `db:"bbox"`
	PolygonBytes []byte    `db:"polygon"`
	Source       string    `db:"source"`
	JobID        *string   `db:"job_id"`
	CreatedAt    time.Time `db:"created_at"`
	UpdatedAt    time.Time `db:"updated_at"`
}

type Annotation struct {
	ID        string    `json:"id"`
	ImageID   string    `json:"image_id"`
	LabelID   *string   `json:"label_id,omitempty"`
	LabelName string    `json:"label_name,omitempty"`
	BBox      *BBox     `json:"bbox,omitempty"`
	Polygon   []Point   `json:"polygon,omitempty"`
	Source    string    `json:"source"`
	JobID     *string   `json:"job_id,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

func RowToAnnotation(r AnnotationRow) (Annotation, error) {
	a := Annotation{
		ID:        r.ID,
		ImageID:   r.ImageID,
		LabelID:   r.LabelID,
		Source:    r.Source,
		JobID:     r.JobID,
		CreatedAt: r.CreatedAt,
		UpdatedAt: r.UpdatedAt,
	}
	if r.LabelName != nil {
		a.LabelName = *r.LabelName
	}
	if len(r.BBoxBytes) > 0 {
		var bbox BBox
		if err := json.Unmarshal(r.BBoxBytes, &bbox); err != nil {
			return Annotation{}, err
		}
		a.BBox = &bbox
	}
	if len(r.PolygonBytes) > 0 {
		var polygon []Point
		if err := json.Unmarshal(r.PolygonBytes, &polygon); err != nil {
			return Annotation{}, err
		}
		a.Polygon = polygon
	}
	return a, nil
}

// ImageEventSource records which Workflow Event evidence an image was copied from.
// It has no foreign key to the Event, so it outlives the Event's retention purge.
type ImageEventSource struct {
	ImageID      string    `db:"image_id"      json:"image_id"`
	DatasetID    string    `db:"dataset_id"    json:"dataset_id"`
	EventID      string    `db:"event_id"      json:"event_id"`
	EvidenceID   string    `db:"evidence_id"   json:"evidence_id"`
	EventType    string    `db:"event_type"    json:"event_type"`
	DeploymentID string    `db:"deployment_id" json:"deployment_id"`
	EdgeKey      string    `db:"edge_key"      json:"edge_key"`
	CameraKey    string    `db:"camera_key"    json:"camera_key"`
	OccurredAt   time.Time `db:"occurred_at"   json:"occurred_at"`
	CreatedBy    *string   `db:"created_by"    json:"created_by,omitempty"`
	CreatedAt    time.Time `db:"created_at"    json:"created_at"`
}
