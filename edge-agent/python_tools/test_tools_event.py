import json
import os
import tempfile
import unittest
from unittest.mock import patch

from tools import configure_workflow, event, set_event_context, set_tool_configs


class EventToolTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.env = patch.dict(os.environ, {
            "EVENT_SPOOL_DIR": self.temp_dir.name,
            "EVENT_SPOOL_MAX_ITEMS": "10",
            "EVENT_SPOOL_MAX_BYTES": "1048576",
        })
        self.env.start()
        set_tool_configs({
            "event-1": {
                "event_type": "safety.person_detected",
                "schema_version": 1,
                "persistence_mode": "full_payload",
                "node_id": "node-1",
            },
        })
        set_event_context({
            "project_id": "project-1",
            "workflow_version_id": "version-1",
            "deployment_id": "deployment-1",
            "edge_id": "edge-1",
        })

    def tearDown(self):
        self.env.stop()
        self.temp_dir.cleanup()

    def test_emit_writes_atomic_spool_record(self):
        event_id = event.emit("event-1", {"confidence": 0.91})
        path = os.path.join(self.temp_dir.name, f"{event_id}.event.json")
        self.assertTrue(os.path.exists(path))
        with open(path, "r", encoding="utf-8") as handle:
            record = json.load(handle)
        self.assertEqual(record["envelope"]["event_id"], event_id)
        self.assertEqual(record["envelope"]["source"]["node_id"], "node-1")
        self.assertEqual(record["envelope"]["payload"]["confidence"], 0.91)
        # Windows does not implement POSIX chmod permission bits; the Edge
        # production target is Linux, where the 0600 assertion is meaningful.
        if os.name != "nt":
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)

    def test_emit_rejects_non_object_payload(self):
        with self.assertRaises(TypeError):
            event.emit("event-1", ["not", "an", "object"])

    def test_emit_rejects_when_spool_is_full(self):
        with patch.dict(os.environ, {"EVENT_SPOOL_MAX_ITEMS": "0"}):
            with self.assertRaises(RuntimeError):
                event.emit("event-1", {"confidence": 0.91})

    def test_emit_reuses_shared_quota_between_rescans(self):
        original_scandir = os.scandir
        with patch("tools.os.scandir", wraps=original_scandir) as scandir:
            event.emit("event-1", {"confidence": 0.91})
            event.emit("event-1", {"confidence": 0.92})
        self.assertEqual(scandir.call_count, 1)

    def test_configure_workflow_binds_published_node_identity(self):
        configure_workflow({
            "nodes": [{
                "id": "published-node",
                "type": "event",
                "data": {
                    "tool_key": "published-event",
                    "config": {
                        "event_type": "quality.defect_detected",
                        "schema_version": 2,
                        "persistence_mode": "none",
                    },
                },
            }],
        }, {
            "project_id": "project-1",
            "workflow_version_id": "version-1",
            "deployment_id": "deployment-1",
            "edge_id": "edge-1",
        })
        event_id = event.emit("published-event", {"class": "scratch"})
        with open(os.path.join(self.temp_dir.name, f"{event_id}.event.json"), "r", encoding="utf-8") as handle:
            envelope = json.load(handle)["envelope"]
        self.assertEqual(envelope["source"]["node_id"], "published-node")
        self.assertEqual(envelope["schema_version"], 2)


if __name__ == "__main__":
    unittest.main()
