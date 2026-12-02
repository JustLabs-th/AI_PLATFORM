package http

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"ai-service/internal/domain"
)

func cams(keys ...string) []domain.Camera {
	out := make([]domain.Camera, len(keys))
	for i, k := range keys {
		out[i] = domain.Camera{CameraKey: k, Enabled: true}
	}
	return out
}

func TestEdgeCameraKeysAreEnabledOnesInNaturalOrder(t *testing.T) {
	all := cams("cam10", "cam2", "Cam1", "cam02-curing", "cam01-curing")
	all = append(all, domain.Camera{CameraKey: "off", Enabled: false}, domain.Camera{CameraKey: "cam2", Enabled: true}, domain.Camera{CameraKey: "", Enabled: true})
	got := edgeCameraKeys(all)
	want := []string{"Cam1", "cam01-curing", "cam2", "cam02-curing", "cam10"} // cam2 is numerically 2, and shorter than cam02-curing
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v (disabled, empty and duplicate keys out; cam2 before cam10)", got, want)
	}
}

func TestNaturalLessIsAStrictOrder(t *testing.T) {
	for _, c := range [][2]string{{"cam1", "cam2"}, {"cam2", "cam10"}, {"cam9", "cam10"}, {"a", "b"}, {"cam", "cam1"}, {"cam01", "cam1x"}} {
		if !naturalLess(c[0], c[1]) || naturalLess(c[1], c[0]) {
			t.Errorf("%q must come before %q and not after", c[0], c[1])
		}
	}
	if naturalLess("cam1", "CAM1") || naturalLess("cam01", "cam1") {
		t.Error("equal when case and leading zeros are ignored")
	}
}

func dashboard(widgets string) json.RawMessage {
	return json.RawMessage(`{"schema_version":1,"global_filters":{"time_range":"24h"},"edge_display":{"enabled":true},"widgets":[` + widgets + `]}`)
}

func widgetsOf(t *testing.T, raw json.RawMessage) []map[string]any {
	t.Helper()
	var def struct {
		Widgets []map[string]any `json:"widgets"`
	}
	if err := json.Unmarshal(raw, &def); err != nil {
		t.Fatal(err)
	}
	return def.Widgets
}

func TestAutoLiveWidgetsGetThisEdgesOwnCameras(t *testing.T) {
	def := dashboard(`{"type":"live","title":"A","camera_slot":1,"width":4},{"type":"live","title":"B","camera_slot":3,"width":4},{"type":"kpi","title":"K","width":4}`)
	out, hasLive := resolveLiveCameras(def, []string{"cam01", "cam02", "cam03"})
	if !hasLive {
		t.Fatal("a dashboard with Live widgets depends on the cameras")
	}
	w := widgetsOf(t, out)
	if len(w) != 3 || w[0]["camera_key"] != "cam01" || w[1]["camera_key"] != "cam03" {
		t.Fatalf("slots 1 and 3 become the Edge's first and third camera: %v", w)
	}
	if _, kept := w[0]["camera_slot"]; kept {
		t.Error("the Edge display does not know camera_slot; it must be resolved away")
	}
	if w[2]["type"] != "kpi" {
		t.Error("other widgets keep their place")
	}
	// The same dashboard on an Edge with other cameras.
	other, _ := resolveLiveCameras(def, []string{"front", "back", "gate"})
	if ow := widgetsOf(t, other); ow[0]["camera_key"] != "front" || ow[1]["camera_key"] != "gate" {
		t.Errorf("each Edge gets its own cameras: %v", ow)
	}
}

func TestLiveWidgetsBeyondTheEdgesCamerasAreLeftOut(t *testing.T) {
	def := dashboard(`{"type":"live","camera_slot":1},{"type":"live","camera_slot":2},{"type":"live","camera_slot":3},{"type":"table"}`)
	out, _ := resolveLiveCameras(def, []string{"only"})
	w := widgetsOf(t, out)
	if len(w) != 2 || w[0]["camera_key"] != "only" || w[1]["type"] != "table" {
		t.Fatalf("an Edge with one camera shows one Live widget and keeps the rest: %v", w)
	}
	none, _ := resolveLiveCameras(def, nil)
	if w := widgetsOf(t, none); len(w) != 1 || w[0]["type"] != "table" {
		t.Fatalf("an Edge with no camera shows no Live widget: %v", w)
	}
}

func TestAFixedCameraThisEdgeLacksIsLeftOutAndOneItHasStays(t *testing.T) {
	def := dashboard(`{"type":"live","camera_key":"cam04-curing-unit3"},{"type":"live","camera_key":"cam01"}`)
	out, _ := resolveLiveCameras(def, []string{"cam01", "cam02"})
	w := widgetsOf(t, out)
	if len(w) != 1 || w[0]["camera_key"] != "cam01" {
		t.Fatalf("a widget made for another Edge's camera can only fail here: %v", w)
	}
	onUnit3, _ := resolveLiveCameras(def, []string{"cam04-curing-unit3"})
	if w := widgetsOf(t, onUnit3); len(w) != 1 || w[0]["camera_key"] != "cam04-curing-unit3" {
		t.Fatalf("on its own Edge the fixed widget is unchanged: %v", w)
	}
}

func TestADashboardWithoutLiveWidgetsIsReturnedByteForByte(t *testing.T) {
	def := dashboard(`{"type":"kpi","title":"K"}`)
	out, hasLive := resolveLiveCameras(def, []string{"a"})
	if hasLive || string(out) != string(def) {
		t.Fatalf("nothing to resolve: hasLive=%v %s", hasLive, out)
	}
	// All Live widgets already resolvable and fixed: also unchanged bytes.
	fixed := dashboard(`{"type":"live","camera_key":"a"}`)
	if out, _ := resolveLiveCameras(fixed, []string{"a"}); string(out) != string(fixed) {
		t.Fatalf("a fixed camera that exists changes nothing: %s", out)
	}
	for _, odd := range []json.RawMessage{json.RawMessage(`{`), json.RawMessage(`[]`), json.RawMessage(`{"widgets":"x"}`)} {
		if out, _ := resolveLiveCameras(odd, []string{"a"}); string(out) != string(odd) {
			t.Errorf("unreadable input comes back as it was: %s", out)
		}
	}
}

func TestBadSlotsAreNotResolved(t *testing.T) {
	// The validator refuses these on save; if one is already stored it must not become camera_key[-1] or panic.
	for _, slot := range []string{"0", "-1", "1.5", `"2"`, "null"} {
		def := dashboard(`{"type":"live","camera_slot":` + slot + `}`)
		out, _ := resolveLiveCameras(def, []string{"a", "b"})
		if w := widgetsOf(t, out); len(w) != 1 {
			t.Errorf("slot %s: the widget stays as stored: %v", slot, w)
		}
	}
}

func TestCameraSetVersionChangesWithTheCameras(t *testing.T) {
	a, b := cameraSetVersion([]string{"cam1", "cam2"}), cameraSetVersion([]string{"cam1", "cam2", "cam3"})
	if a == b || len(a) != 8 {
		t.Fatalf("a new camera must change the version the Edge compares: %s %s", a, b)
	}
	if a != cameraSetVersion([]string{"cam1", "cam2"}) {
		t.Fatal("the same cameras give the same version")
	}
}

func TestValidateDashboardAcceptsAndRefusesCameraSlots(t *testing.T) {
	ok := dashboard(`{"type":"live","camera_slot":3},{"type":"live","camera_key":"cam01"},{"type":"kpi"}`)
	if err := validateDashboardDefinition(ok); err != nil {
		t.Fatalf("valid: %v", err)
	}
	for _, bad := range []string{`{"type":"live","camera_slot":0}`, `{"type":"live","camera_slot":65}`, `{"type":"live","camera_slot":1.5}`,
		`{"type":"live","camera_slot":"2"}`, `{"type":"live","camera_key":` + `"` + strings.Repeat("x", 129) + `"}`, `{"type":"live","camera_key":5}`} {
		if err := validateDashboardDefinition(dashboard(bad)); err == nil {
			t.Errorf("must be refused: %s", bad)
		}
	}
	// Only Live widgets are checked.
	if err := validateDashboardDefinition(dashboard(`{"type":"kpi","camera_slot":0}`)); err != nil {
		t.Errorf("other widgets are not this validator's business: %v", err)
	}
}
