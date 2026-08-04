import struct
import unittest

import tools


class FakeSocket:
    def __init__(self, response):
        self.response = bytearray(response)
        self.sent = bytearray()

    def sendall(self, data):
        self.sent.extend(data)

    def recv(self, size):
        data = self.response[:size]
        del self.response[:size]
        return bytes(data)

    def close(self):
        pass


class PLCToolTests(unittest.TestCase):
    def setUp(self):
        tools._plc_clients.clear()
        tools.set_tool_configs({"plc-1": {
            "protocol": "mc_3e_binary", "host": "127.0.0.1", "port": 5000,
            "allowed_read_ranges": "D0-D999,M0-M999,X0-XFF",
            "allowed_write_ranges": "D100-D199,M100-M110",
        }})

    def test_device_address_bases_and_allowlist(self):
        self.assertEqual(tools._parse_mc_device("D100")[1], 100)
        self.assertEqual(tools._parse_mc_device("X1A")[1], 0x1A)
        tools._require_mc_range(tools._tool_configs["plc-1"], "D100", 10, True)
        with self.assertRaises(PermissionError):
            tools._require_mc_range(tools._tool_configs["plc-1"], "D99", 2, True)

    def test_read_words_uses_qna_3e_binary_batch_read(self):
        data = struct.pack("<HH", 123, 456)
        response = struct.pack("<HBBHBH", 0xD000, 0, 0xFF, 0x03FF, 0, len(data) + 2)
        response += struct.pack("<H", 0) + data
        fake = FakeSocket(response)
        client = tools._MC3EClient(tools._tool_configs["plc-1"])
        client.sock = fake
        tools._plc_clients["plc-1"] = (("127.0.0.1", 5000, 1000), client)

        self.assertEqual(tools.plc.read_words("plc-1", "D100", 2), [123, 456])
        self.assertEqual(struct.unpack_from("<H", fake.sent, 0)[0], 0x5000)
        self.assertEqual(struct.unpack_from("<H", fake.sent, 11)[0], 0x0401)
        self.assertEqual(fake.sent[15:18], (100).to_bytes(3, "little"))
        self.assertEqual(fake.sent[18], 0xA8)

    def test_writes_are_disabled_without_explicit_range(self):
        tools._tool_configs["plc-1"]["allowed_write_ranges"] = ""
        with self.assertRaises(PermissionError):
            tools.plc.write_words("plc-1", "D100", [1])


if __name__ == "__main__":
    unittest.main()
