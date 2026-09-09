package main

import "testing"

func TestValidateCameraConfigs(t *testing.T) {
	tests := []struct {
		name    string
		cameras []CameraConfig
		wantErr bool
	}{
		{name: "rtsp", cameras: []CameraConfig{{Key: "line-1", RtspURL: "rtsp://camera/stream"}}},
		{name: "gige", cameras: []CameraConfig{{Key: "line-2", SourceType: "gige_mvs", GigE: &GigECameraConfig{DeviceIP: "10.10.10.2", SerialNumber: "DA5231116"}}}},
		{name: "missing rtsp url", cameras: []CameraConfig{{Key: "line-1"}}, wantErr: true},
		{name: "missing gige identity", cameras: []CameraConfig{{Key: "line-2", SourceType: "gige_mvs"}}, wantErr: true},
		{name: "duplicate key", cameras: []CameraConfig{{Key: "Line-1", RtspURL: "rtsp://a"}, {Key: "line-1", RtspURL: "rtsp://b"}}, wantErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := validateCameraConfigs(test.cameras)
			if (err != nil) != test.wantErr {
				t.Fatalf("validateCameraConfigs() error = %v, wantErr %v", err, test.wantErr)
			}
		})
	}
}
