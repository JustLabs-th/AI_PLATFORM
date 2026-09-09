package http

import "testing"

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
