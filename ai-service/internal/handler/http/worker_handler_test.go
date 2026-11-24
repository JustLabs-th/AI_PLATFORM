package http

import (
	"context"
	"testing"

	"ai-service/internal/domain"
)

func TestValidateModelOutputMetadata(t *testing.T) {
	tests := []struct {
		name, task, metadata string
		requirePresence      bool
		wantErr              bool
	}{
		{name: "detect classes", task: "detect", metadata: `{"class_names":["0","1","A"]}`, requirePresence: true},
		{name: "detect missing classes strict", task: "detect", metadata: `{}`, requirePresence: true, wantErr: true},
		{name: "detect duplicate", task: "detect", metadata: `{"class_names":["A","A"]}`, requirePresence: true, wantErr: true},
		{name: "pose keypoints", task: "pose", metadata: `{"keypoint_count":17,"class_names":["person"]}`, requirePresence: true},
		{name: "pose missing keypoints strict", task: "pose", metadata: `{"class_names":["person"]}`, requirePresence: true, wantErr: true},

		// Lenient (deployment) mode: a legacy model version with no metadata
		// must not block deploying an already-published workflow, but genuinely
		// malformed metadata still fails.
		{name: "legacy empty blob lenient", task: "detect", metadata: ``, requirePresence: false},
		{name: "legacy empty object lenient", task: "detect", metadata: `{}`, requirePresence: false},
		{name: "lenient still rejects duplicate", task: "detect", metadata: `{"class_names":["A","A"]}`, requirePresence: false, wantErr: true},
		{name: "lenient still rejects bad json", task: "detect", metadata: `{not json`, requirePresence: false, wantErr: true},
		{name: "strict rejects empty blob", task: "detect", metadata: ``, requirePresence: true, wantErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := validateModelOutputMetadata(test.task, []byte(test.metadata), test.requirePresence)
			if (err != nil) != test.wantErr {
				t.Fatalf("error = %v, wantErr %v", err, test.wantErr)
			}
		})
	}
}

func TestBuildJobPayloadScopesPredictJobsToImageIDs(t *testing.T) {
	h := &WorkerHandler{}
	datasetID := "ds-1"
	build := func(raw string) map[string]any {
		payload := []byte(raw)
		p, err := h.buildJobPayload(context.Background(), domain.TrainingJob{ID: "job-1", DatasetID: &datasetID, JobType: "predict", Payload: &payload})
		if err != nil {
			t.Fatalf("buildJobPayload: %v", err)
		}
		return p
	}

	scoped := build(`{"confidence":0.5,"save_annotations":true,"image_ids":["img-a","img-b",""]}`)
	ids, ok := scoped["imageIds"].([]string)
	if !ok || len(ids) != 2 || ids[0] != "img-a" || ids[1] != "img-b" {
		t.Fatalf("imageIds = %#v, want [img-a img-b] with the empty id dropped", scoped["imageIds"])
	}
	if _, present := build(`{"confidence":0.5,"save_annotations":true}`)["imageIds"]; present {
		t.Fatal("a job without image_ids must keep predicting on the whole dataset (no imageIds key)")
	}
	if _, present := build(`{"image_ids":[]}`)["imageIds"]; present {
		t.Fatal("an empty image_ids list must not scope the job")
	}
}
