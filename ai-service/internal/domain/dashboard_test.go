package domain

import (
	"encoding/json"
	"testing"
)

func TestShownOnEdge(t *testing.T) {
	cases := []struct {
		name string
		def  string
		edge string
		want bool
	}{
		{"no edge_display", `{"schema_version":1,"widgets":[]}`, "edge-a", false},
		{"disabled", `{"edge_display":{"enabled":false}}`, "edge-a", false},
		{"enabled for every edge", `{"edge_display":{"enabled":true}}`, "edge-a", true},
		{"listed edge", `{"edge_display":{"enabled":true,"edge_ids":["edge-a","edge-b"]}}`, "edge-b", true},
		{"other edge", `{"edge_display":{"enabled":true,"edge_ids":["edge-a"]}}`, "edge-z", false},
		{"invalid json", `{`, "edge-a", false},
	}
	for _, c := range cases {
		if got := ShownOnEdge(json.RawMessage(c.def), c.edge); got != c.want {
			t.Errorf("%s: ShownOnEdge = %v, want %v", c.name, got, c.want)
		}
	}
}
