"""Exercise real TLS handshakes without a GPU or external network."""
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import ipaddress
from pathlib import Path
import ssl
import tempfile
import threading
from types import SimpleNamespace
import unittest

from worker.jobs import augment_detect, infer_test
import requests


@unittest.skipUnless(importlib.util.find_spec("cryptography"), "cryptography required for local TLS fixture")
class TLSIntegrationTests(unittest.TestCase):
    def test_untrusted_server_never_receives_service_credential(self):
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import NameOID

        received = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                received.append("get")
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"fixture")

            def do_POST(self):
                received.append(self.headers.get("X-Internal-Secret"))
                self.rfile.read(int(self.headers.get("Content-Length", "0")))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"success":true,"data":{"imageId":"fixture-image"}}')

            def log_message(self, *args):
                pass

        with tempfile.TemporaryDirectory() as temp:
            key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
            now = datetime.now(timezone.utc)
            cert = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject)
                    .public_key(key.public_key()).serial_number(x509.random_serial_number())
                    .not_valid_before(now-timedelta(minutes=1)).not_valid_after(now+timedelta(hours=1))
                    .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), critical=False)
                    .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
                    .sign(key, hashes.SHA256()))
            cert_path, key_path = Path(temp)/"ca.pem", Path(temp)/"key.pem"
            cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
            key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
            server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(cert_path, key_path)
            server.socket = context.wrap_socket(server.socket, server_side=True)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                base = f"https://127.0.0.1:{server.server_port}"
                cfg = SimpleNamespace(tls_verify=True, tls_ca_bundle="", media_service_url=base,
                                      internal_secret="fixture-service-credential")
                with self.assertRaises(requests.exceptions.SSLError):
                    augment_detect._upload_image(cfg, "dataset", b"fixture", "fixture.jpg", "image/jpeg")
                self.assertEqual(received, [])
                destination = str(Path(temp)/"download")
                with self.assertRaises(RuntimeError):
                    infer_test._download_file(cfg, base+"/model?signature=fixture", destination)
                self.assertEqual(received, [])
                cfg.tls_ca_bundle = str(cert_path)
                self.assertEqual(augment_detect._upload_image(cfg, "dataset", b"fixture", "fixture.jpg", "image/jpeg"), "fixture-image")
                infer_test._download_file(cfg, base+"/model?signature=fixture", destination)
                self.assertEqual(Path(destination).read_bytes(), b"fixture")
                self.assertEqual(received, ["fixture-service-credential", "get"])
            finally:
                server.shutdown()
                server.server_close()
                thread.join()


if __name__ == "__main__":
    unittest.main()
