package http

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"sort"
	"strings"

	"ai-service/internal/domain"
)

// A dashboard is a template: every Edge it is shown on renders it from its own events and plays its own
// cameras. A Live widget used to name one camera_key, so shown on another Edge it asked for a camera that Edge
// does not have and failed. A Live widget can now say "the Nth camera of each Edge" (camera_slot); the backend
// resolves it to this Edge's real camera before the Edge pulls the dashboard, so the Edge display needs no change.
//
// The Edge's cameras are its enabled cameras in natural name order (cam2 before cam10), the same order the editor
// uses to number them.

// maxLiveCameraSlot bounds camera_slot; an Edge runs a handful of cameras.
const maxLiveCameraSlot = 64

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

// naturalLess orders names with numbers inside them the way a person does: cam2 < cam10, case ignored.
func naturalLess(a, b string) bool {
	a, b = strings.ToLower(a), strings.ToLower(b)
	for a != "" && b != "" {
		if isDigit(a[0]) && isDigit(b[0]) {
			i, j := 0, 0
			for i < len(a) && isDigit(a[i]) {
				i++
			}
			for j < len(b) && isDigit(b[j]) {
				j++
			}
			na, nb := strings.TrimLeft(a[:i], "0"), strings.TrimLeft(b[:j], "0")
			if len(na) != len(nb) {
				return len(na) < len(nb)
			}
			if na != nb {
				return na < nb
			}
			a, b = a[i:], b[j:]
			continue
		}
		if a[0] != b[0] {
			return a[0] < b[0]
		}
		a, b = a[1:], b[1:]
	}
	return len(a) < len(b)
}

// edgeCameraKeys are the enabled cameras of an Edge by key in natural order; this is what "camera N" means.
func edgeCameraKeys(cameras []domain.Camera) []string {
	keys := make([]string, 0, len(cameras))
	seen := map[string]bool{}
	for _, c := range cameras {
		if c.Enabled && c.CameraKey != "" && !seen[c.CameraKey] {
			seen[c.CameraKey] = true
			keys = append(keys, c.CameraKey)
		}
	}
	sort.SliceStable(keys, func(i, j int) bool {
		if naturalLess(keys[i], keys[j]) {
			return true
		}
		if naturalLess(keys[j], keys[i]) {
			return false
		}
		return keys[i] < keys[j]
	})
	return keys
}

// resolveLiveCameras tailors a dashboard definition to one Edge's cameras and reports whether it has Live widgets at
// all (only then does the result depend on the cameras). A Live widget with camera_slot N gets the Edge's Nth camera,
// or is left out when the Edge has fewer. A Live widget that names a camera this Edge does not have is left out too:
// it was made for another Edge and can only fail here. Everything else is untouched. A definition that cannot be read
// is returned as it is.
func resolveLiveCameras(definition json.RawMessage, keys []string) (json.RawMessage, bool) {
	var def map[string]any
	if json.Unmarshal(definition, &def) != nil {
		return definition, false
	}
	widgets, _ := def["widgets"].([]any)
	onEdge := map[string]bool{}
	for _, key := range keys {
		onEdge[key] = true
	}
	hasLive, changed := false, false
	kept := make([]any, 0, len(widgets))
	for _, raw := range widgets {
		widget, _ := raw.(map[string]any)
		if widget == nil || widget["type"] != "live" {
			kept = append(kept, raw)
			continue
		}
		hasLive = true
		if slot, ok := widget["camera_slot"].(float64); ok && slot >= 1 && slot == float64(int(slot)) {
			if int(slot) > len(keys) {
				changed = true
				continue
			}
			widget["camera_key"] = keys[int(slot)-1]
			delete(widget, "camera_slot")
			changed = true
			kept = append(kept, widget)
			continue
		}
		if key, _ := widget["camera_key"].(string); key != "" && !onEdge[key] {
			changed = true
			continue
		}
		kept = append(kept, raw)
	}
	if !hasLive || !changed {
		return definition, hasLive
	}
	def["widgets"] = kept
	out, err := json.Marshal(def)
	if err != nil {
		return definition, hasLive
	}
	return out, hasLive
}

// cameraSetVersion is a short digest of an Edge's cameras. It is appended to the dashboard's version string so the
// Edge display, which redraws only when that string changes, redraws when the Edge gains or loses a camera.
func cameraSetVersion(keys []string) string {
	sum := sha256.Sum256([]byte(strings.Join(keys, "\n")))
	return hex.EncodeToString(sum[:4])
}

// validateLiveWidgets checks the fields a Live widget carries: camera_slot is a whole number from 1 to
// maxLiveCameraSlot and camera_key a short string.
func validateLiveWidgets(widgets []json.RawMessage) string {
	for _, raw := range widgets {
		var widget map[string]any
		if json.Unmarshal(raw, &widget) != nil || widget["type"] != "live" {
			continue
		}
		if v, present := widget["camera_slot"]; present && v != nil {
			slot, ok := v.(float64)
			if !ok || slot != float64(int(slot)) || slot < 1 || slot > maxLiveCameraSlot {
				return "live widget camera_slot must be a whole number from 1 to 64"
			}
		}
		if v, present := widget["camera_key"]; present && v != nil {
			if key, ok := v.(string); !ok || len(key) > 128 {
				return "live widget camera_key must be a short string"
			}
		}
	}
	return ""
}
