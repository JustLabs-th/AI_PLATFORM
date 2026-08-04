import sys
import types
import unittest
from unittest.mock import MagicMock, patch

from tools import (
    CameraTool,
    ModelTool,
    _apply_track_stability,
    _frame_counters,
    _model_cache,
    _normalize_detections,
    _track_state,
    set_tool_configs,
    _zone_frame_counters,
    _zone_track_state,
)


class _FakeBoxes:
    """Minimal stand-in for ultralytics' Boxes: exposes .xyxy/.cls/.conf as
    lists of objects with a .cpu().numpy() chain, matching what
    _normalize_detections actually calls."""

    class _Tensor:
        def __init__(self, value):
            self._value = value

        def cpu(self):
            return self

        def numpy(self):
            return self._value

    def __init__(self, rows):
        # rows: list of (x1, y1, x2, y2, cls, conf)
        self._rows = rows
        self.xyxy = [self._Tensor([r[0], r[1], r[2], r[3]]) for r in rows]
        self.cls = [self._Tensor(r[4]) for r in rows]
        self.conf = [self._Tensor(r[5]) for r in rows]

    def __len__(self):
        return len(self._rows)


class _FakeResult:
    def __init__(self, boxes, orig_shape, names):
        self.boxes = boxes
        self.orig_shape = orig_shape
        self.names = names


class ModelToolTests(unittest.TestCase):
    def setUp(self):
        set_tool_configs({})
        _model_cache.clear()
        _track_state.clear()
        _frame_counters.clear()
        _zone_frame_counters.clear()
        _zone_track_state.clear()

    def tearDown(self):
        set_tool_configs({})
        _model_cache.clear()
        _track_state.clear()
        _frame_counters.clear()
        _zone_frame_counters.clear()
        _zone_track_state.clear()

    def test_predict_raises_when_configured_model_key_missing_on_disk(self):
        # Regression: a configured (non-default) model_key that doesn't
        # resolve to a real file used to be silently swallowed into a fake
        # "status": "success" empty-detections result. It must now surface
        # as a real error — this is a genuine deployment/config problem
        # (model never downloaded, or a bad fixed path), not something to
        # paper over with a substituted model.
        set_tool_configs({"model_1": {"model_key": "/nonexistent/path/model.pt"}})
        with self.assertRaises(RuntimeError):
            ModelTool().predict("model_1", image=object())

    def test_predict_uses_bundled_model_only_for_never_configured_sentinel(self):
        # The "default_model" sentinel (tool_key never got a model_key at
        # all — no fixed value, no deployment binding) is the one case that
        # should still work out of the box for authoring/testing, not raise.
        set_tool_configs({"model_1": {}})
        fake_yolo_module = types.ModuleType("ultralytics")
        mock_model_instance = MagicMock()
        mock_model_instance.predict.return_value = [_FakeResult(None, (100, 100), {})]
        fake_yolo_module.YOLO = MagicMock(return_value=mock_model_instance)
        with patch.dict(sys.modules, {"ultralytics": fake_yolo_module}):
            result = ModelTool().predict("model_1", image=object())
        self.assertEqual(result, {"model_key": "yolov8n.pt", "confidence_threshold": 0.5, "detections": []})
        fake_yolo_module.YOLO.assert_called_once_with("yolov8n.pt")

    def test_predict_caches_loaded_model_across_calls(self):
        # Previously a brand new YOLO(...) was constructed (reloading
        # weights from disk) on every single predict() call.
        set_tool_configs({"model_1": {}})
        fake_yolo_module = types.ModuleType("ultralytics")
        mock_model_instance = MagicMock()
        mock_model_instance.predict.return_value = [_FakeResult(None, (100, 100), {})]
        fake_yolo_module.YOLO = MagicMock(return_value=mock_model_instance)
        with patch.dict(sys.modules, {"ultralytics": fake_yolo_module}):
            ModelTool().predict("model_1", image=object())
            ModelTool().predict("model_1", image=object())
        fake_yolo_module.YOLO.assert_called_once()
        self.assertEqual(mock_model_instance.predict.call_count, 2)

    def test_predict_returns_canonical_normalized_detections(self):
        # Must match ai-worker's predict.py bounding_box_normalized
        # convention (center x/y, width/height, all normalized 0-1) — a
        # detection from tools.model.predict() must be interchangeable with
        # one produced by the training/prediction worker. x/y must also sit
        # flat on each detection (not nested under "bbox"), since
        # tools.camera.filter_by_zone/in_zone reads det.get("x")/det.get("y")
        # directly.
        set_tool_configs({"model_1": {}})
        # A 200x100 (w x h) image; one box at x=[50,150] y=[25,75] -> a
        # centered box spanning half the image in both dimensions.
        boxes = _FakeBoxes([(50.0, 25.0, 150.0, 75.0, 0, 0.9123456)])
        fake_result = _FakeResult(boxes, orig_shape=(100, 200), names={0: "person"})
        fake_yolo_module = types.ModuleType("ultralytics")
        mock_model_instance = MagicMock()
        mock_model_instance.predict.return_value = [fake_result]
        fake_yolo_module.YOLO = MagicMock(return_value=mock_model_instance)
        with patch.dict(sys.modules, {"ultralytics": fake_yolo_module}):
            result = ModelTool().predict("model_1", image=object())
        self.assertEqual(result["detections"], [{
            "label": "person",
            "confidence": 0.912346,
            "x": 0.5,
            "y": 0.5,
            "width": 0.5,
            "height": 0.5,
        }])

    def test_normalize_detections_handles_no_boxes(self):
        self.assertEqual(_normalize_detections([_FakeResult(None, (100, 100), {})]), [])
        self.assertEqual(_normalize_detections([]), [])

    def test_predict_passes_yolo_tunables_and_no_device_override(self):
        # Regression: "Execution Device" config/UI was removed (a hardcoded
        # device=0 for "auto" broke on Edges without a GPU at index 0 —
        # ultralytics already auto-selects CUDA/CPU on its own). iou/max_det
        # replace it as tunable YOLO inference parameters, each with a sane
        # default when unconfigured.
        set_tool_configs({"model_1": {"iou": 0.3, "max_det": 50}})
        fake_yolo_module = types.ModuleType("ultralytics")
        mock_model_instance = MagicMock()
        mock_model_instance.predict.return_value = [_FakeResult(None, (100, 100), {})]
        fake_yolo_module.YOLO = MagicMock(return_value=mock_model_instance)
        with patch.dict(sys.modules, {"ultralytics": fake_yolo_module}):
            ModelTool().predict("model_1", image=object())
        _, kwargs = mock_model_instance.predict.call_args
        self.assertEqual(kwargs["iou"], 0.3)
        self.assertEqual(kwargs["max_det"], 50)
        self.assertNotIn("device", kwargs)
        self.assertNotIn("imgsz", kwargs)

    def test_predict_defaults_yolo_tunables_when_unconfigured(self):
        set_tool_configs({"model_1": {}})
        fake_yolo_module = types.ModuleType("ultralytics")
        mock_model_instance = MagicMock()
        mock_model_instance.predict.return_value = [_FakeResult(None, (100, 100), {})]
        fake_yolo_module.YOLO = MagicMock(return_value=mock_model_instance)
        with patch.dict(sys.modules, {"ultralytics": fake_yolo_module}):
            ModelTool().predict("model_1", image=object())
        _, kwargs = mock_model_instance.predict.call_args
        self.assertEqual(kwargs["iou"], 0.45)
        self.assertEqual(kwargs["max_det"], 300)

    def test_predict_uses_track_when_enabled_and_returns_track_id(self):
        # track=True must call model.track() (persist=True, so the tracker
        # keeps state across calls on the same cached model instance) instead
        # of model.predict(), and each detection must carry the resulting
        # boxes.id as a flat "track_id" field alongside the usual bbox fields.
        set_tool_configs({"model_1": {"track": True}})
        boxes = _FakeBoxes([(50.0, 25.0, 150.0, 75.0, 0, 0.9)])
        boxes.id = [_FakeBoxes._Tensor(7)]
        fake_result = _FakeResult(boxes, orig_shape=(100, 200), names={0: "person"})
        fake_yolo_module = types.ModuleType("ultralytics")
        mock_model_instance = MagicMock()
        mock_model_instance.track.return_value = [fake_result]
        fake_yolo_module.YOLO = MagicMock(return_value=mock_model_instance)
        with patch.dict(sys.modules, {"ultralytics": fake_yolo_module}):
            result = ModelTool().predict("model_1", image=object())
        mock_model_instance.predict.assert_not_called()
        _, kwargs = mock_model_instance.track.call_args
        self.assertTrue(kwargs["persist"])
        self.assertEqual(result["detections"][0]["track_id"], 7)

    def test_predict_omits_track_id_when_tracking_disabled(self):
        set_tool_configs({"model_1": {}})
        boxes = _FakeBoxes([(50.0, 25.0, 150.0, 75.0, 0, 0.9)])
        fake_result = _FakeResult(boxes, orig_shape=(100, 200), names={0: "person"})
        fake_yolo_module = types.ModuleType("ultralytics")
        mock_model_instance = MagicMock()
        mock_model_instance.predict.return_value = [fake_result]
        fake_yolo_module.YOLO = MagicMock(return_value=mock_model_instance)
        with patch.dict(sys.modules, {"ultralytics": fake_yolo_module}):
            result = ModelTool().predict("model_1", image=object())
        self.assertNotIn("track_id", result["detections"][0])

    def test_apply_track_stability_suppresses_until_min_frames_reached(self):
        # A track_id below min_track_frames must be dropped; once it has
        # appeared enough consecutive calls, it starts passing through.
        det = {"track_id": 7, "confidence": 0.8}
        r1 = _apply_track_stability("model_1", [det], min_track_frames=3, smoothing_window=1)
        r2 = _apply_track_stability("model_1", [det], min_track_frames=3, smoothing_window=1)
        r3 = _apply_track_stability("model_1", [det], min_track_frames=3, smoothing_window=1)
        self.assertEqual(r1, [])
        self.assertEqual(r2, [])
        self.assertEqual(len(r3), 1)
        self.assertEqual(r3[0]["track_id"], 7)

    def test_apply_track_stability_smooths_confidence_across_calls(self):
        r1 = _apply_track_stability(
            "model_1", [{"track_id": 1, "confidence": 0.9}], min_track_frames=1, smoothing_window=2)
        r2 = _apply_track_stability(
            "model_1", [{"track_id": 1, "confidence": 0.5}], min_track_frames=1, smoothing_window=2)
        self.assertEqual(r1[0]["confidence"], 0.9)
        self.assertEqual(r2[0]["confidence"], 0.7)  # mean(0.9, 0.5)

    def test_apply_track_stability_passes_through_detections_without_track_id(self):
        det = {"confidence": 0.8}  # tracking off / no id assigned this frame
        result = _apply_track_stability("model_1", [det], min_track_frames=5, smoothing_window=1)
        self.assertEqual(result, [det])

    def test_apply_track_stability_prunes_stale_tracks(self):
        _apply_track_stability("model_1", [{"track_id": 1, "confidence": 0.9}], min_track_frames=1, smoothing_window=1)
        self.assertIn(1, _track_state["model_1"])
        for _ in range(31):
            _apply_track_stability("model_1", [], min_track_frames=1, smoothing_window=1)
        self.assertNotIn(1, _track_state["model_1"])

    def test_predict_applies_stability_filter_when_configured(self):
        set_tool_configs({"model_1": {"track": True, "min_track_frames": 2}})
        boxes = _FakeBoxes([(50.0, 25.0, 150.0, 75.0, 0, 0.9)])
        boxes.id = [_FakeBoxes._Tensor(3)]
        fake_result = _FakeResult(boxes, orig_shape=(100, 200), names={0: "person"})
        fake_yolo_module = types.ModuleType("ultralytics")
        mock_model_instance = MagicMock()
        mock_model_instance.track.return_value = [fake_result]
        fake_yolo_module.YOLO = MagicMock(return_value=mock_model_instance)
        with patch.dict(sys.modules, {"ultralytics": fake_yolo_module}):
            first = ModelTool().predict("model_1", image=object())
            second = ModelTool().predict("model_1", image=object())
        self.assertEqual(first["detections"], [])
        self.assertEqual(len(second["detections"]), 1)

    def test_zone_entries_emits_once_per_entry_and_again_after_exit(self):
        set_tool_configs({"camera-1": {"zones": [{
            "id": "stop-zone", "name": "Stop Zone",
            "polygon": [[0.4, 0.4], [0.8, 0.4], [0.8, 0.9], [0.4, 0.9]],
        }]}})
        camera = CameraTool()
        outside = {"track_id": 7, "label": "car", "confidence": 0.9, "x": 0.2, "y": 0.5, "width": 0.1, "height": 0.1}
        inside = {**outside, "x": 0.6}
        self.assertEqual(camera.zone_entries("camera-1", "Stop Zone", [outside]), [])
        first = camera.zone_entries("camera-1", "Stop Zone", [inside])
        self.assertEqual(len(first), 1)
        self.assertEqual(first[0]["zone_id"], "stop-zone")
        self.assertEqual(camera.zone_entries("camera-1", "Stop Zone", [inside]), [])
        self.assertEqual(camera.zone_entries("camera-1", "Stop Zone", [outside]), [])
        self.assertEqual(len(camera.zone_entries("camera-1", "Stop Zone", [inside])), 1)

    def test_zone_entries_filters_non_car_and_requires_tracking(self):
        set_tool_configs({"camera-1": {"zones": [{
            "id": "zone-1", "name": "Zone 1",
            "polygon": [[0, 0], [1, 0], [1, 1], [0, 1]],
        }]}})
        camera = CameraTool()
        person = {"track_id": 1, "label": "person", "x": 0.5, "y": 0.5, "height": 0.1}
        self.assertEqual(camera.zone_entries("camera-1", "Zone 1", [person]), [])
        car_without_track = {"label": "car", "x": 0.5, "y": 0.5, "height": 0.1}
        with self.assertRaisesRegex(RuntimeError, "track_id missing"):
            camera.zone_entries("camera-1", "Zone 1", [car_without_track])

    def test_camera_capture_fails_closed_without_resolved_url(self):
        set_tool_configs({"camera-1": {"camera_key": "cam1"}})
        with self.assertRaisesRegex(RuntimeError, "no resolved RTSP URL"):
            CameraTool().capture("camera-1")


if __name__ == "__main__":
    unittest.main()
