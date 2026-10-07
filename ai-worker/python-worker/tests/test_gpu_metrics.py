import subprocess
import unittest
from unittest.mock import patch

from worker.gpu_metrics import collect_gpu_metrics, parse_nvidia_smi_csv


class GpuMetricsTests(unittest.TestCase):
    def test_parses_real_rtx_5090_line_and_unsupported_fields(self):
        # Real output from worker-01 (2026-10-07), plus a second GPU without a fan sensor.
        text = "0, NVIDIA GeForce RTX 5090, 0, 1026, 32607, 34, 4.42, 575.00, 0\n" \
               "1, NVIDIA A2, 87, 14000, 15356, 71, 58.20, 60.00, [N/A]\n"
        gpus = parse_nvidia_smi_csv(text)
        self.assertEqual(gpus[0], {
            "index": 0, "name": "NVIDIA GeForce RTX 5090", "utilization_pct": 0.0,
            "memory_used_mb": 1026.0, "memory_total_mb": 32607.0, "temperature_c": 34.0,
            "power_w": 4.42, "power_limit_w": 575.0, "fan_pct": 0.0,
        })
        self.assertIsNone(gpus[1]["fan_pct"])
        self.assertEqual(gpus[1]["utilization_pct"], 87.0)

    def test_malformed_lines_are_skipped(self):
        self.assertEqual(parse_nvidia_smi_csv("garbage\n\n0, x, 1\n"), [])
        self.assertEqual(parse_nvidia_smi_csv("[N/A], gpu, 1, 2, 3, 4, 5, 6, 7\n"), [])

    def test_no_gpu_or_failing_tool_gives_empty_list(self):
        with patch("worker.gpu_metrics.subprocess.run", side_effect=FileNotFoundError("nvidia-smi")):
            self.assertEqual(collect_gpu_metrics(), [])
        with patch("worker.gpu_metrics.subprocess.run", side_effect=subprocess.TimeoutExpired("nvidia-smi", 3)):
            self.assertEqual(collect_gpu_metrics(), [])
        with patch("worker.gpu_metrics.subprocess.run",
                   return_value=subprocess.CompletedProcess([], 9, stdout="", stderr="NVIDIA-SMI has failed")):
            self.assertEqual(collect_gpu_metrics(), [])


if __name__ == "__main__":
    unittest.main()
