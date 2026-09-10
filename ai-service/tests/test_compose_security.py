"""Render Compose using fixture credentials only; never start a service."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


class ComposeSecurityTests(unittest.TestCase):
    def render(self, production=False, legacy=False, missing=False):
        env = dict(os.environ)
        for key in ("S3_ACCESS_KEY", "S3_SECRET_KEY", "MINIO_ACCESS_KEY", "MINIO_SECRET_KEY",
                    "JWT_SECRET", "SERVICE_TOKEN", "AI_DB_PASSWORD"):
            env.pop(key, None)
        env.update(JWT_SECRET="fixture-jwt-value-that-is-at-least-32-bytes",
                   SERVICE_TOKEN="fixture-service-value", AI_DB_PASSWORD="fixture-db-value",
                   S3_PUBLIC_URL="https://objects.example.test", S3_BUCKET_NAME="fixture-bucket")
        if not missing:
            prefix = "MINIO" if legacy else "S3"
            env[prefix+"_ACCESS_KEY"] = "fixture-access"
            env[prefix+"_SECRET_KEY"] = "fixture-secret"
        with tempfile.TemporaryDirectory() as temp:
            empty = Path(temp)/"empty.env"
            empty.touch()
            filename = "docker-compose.prod.yml" if production else "docker-compose.yml"
            args = ["docker", "compose", "--env-file", str(empty), "-f", str(ROOT/filename)]
            if not production:
                args += ["-f", str(ROOT/"docker-compose.local.yml")]
            args += ["config", "--no-env-resolution", "--format", "json"]
            result = subprocess.run(args, env=env, capture_output=True, text=True)
        if missing:
            self.assertNotEqual(result.returncode, 0, "missing credentials accepted")
            return
        self.assertEqual(result.returncode, 0, "Compose fixture rendering failed")
        return json.loads(result.stdout)["services"]

    def test_private_storage_and_consistent_credentials(self):
        for production in (False, True):
            for legacy in (False, True):
                with self.subTest(production=production, legacy=legacy):
                    services = self.render(production, legacy)
                    api = services["ai-service"]["environment"]
                    server = services["minio"]["environment"]
                    init = services["minio-init"]["environment"]
                    self.assertEqual(api["S3_ACCESS_KEY"], server["MINIO_ROOT_USER"])
                    self.assertEqual(api["S3_SECRET_KEY"], server["MINIO_ROOT_PASSWORD"])
                    self.assertEqual(api["S3_ACCESS_KEY"], init["S3_ACCESS_KEY"])
                    self.assertEqual(api["S3_SECRET_KEY"], init["S3_SECRET_KEY"])
                    ports = services["minio"].get("ports", [])
                    expected_host = "192.168.100.5" if production else "127.0.0.1"
                    self.assertTrue(ports)
                    self.assertTrue(all(port["host_ip"] == expected_host for port in ports))
                    entrypoint = services["minio-init"]["entrypoint"]
                    self.assertEqual(entrypoint[:2], ["/bin/sh", "-ec"])
                    self.assertEqual(len(entrypoint), 3)
                    self.assertIn("mc anonymous set none", entrypoint[2])
                    self.assertNotIn("mc anonymous set download", entrypoint[2])

    def test_missing_credentials_fail_closed(self):
        for production in (False, True):
            self.render(production=production, missing=True)


if __name__ == "__main__":
    unittest.main()
