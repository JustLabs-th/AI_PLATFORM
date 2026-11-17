"""Exercise the real guard on disposable paths; never touch a service or device."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

GUARD = Path(__file__).resolve().parents[1] / 'edge-agent-update-guard.sh'
REQUEST = '11111111-2222-4333-8444-555555555555'


@unittest.skipUnless(os.name == 'posix', 'guard requires POSIX directory fsync')
class GuardTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.agent, self.native = self.root / 'agent', self.root / 'native'
        self.agent.write_text('candidate-agent')
        self.native.write_text('candidate-native')
        backup = self.root / 'update-backups' / REQUEST
        backup.mkdir(parents=True)
        (backup / 'edge-agent').write_text('previous-agent')
        (backup / 'ai-edge-ingest-manager').write_text('previous-native')
        self.journal = self.root / 'bundle-update.json'

    def save(self, **extra):
        state = dict(request_id=REQUEST, version='1.9.42', state='installed_unverified', phase='complete', starts=0)
        state.update(extra)
        self.journal.write_text(json.dumps(state))

    def run_guard(self):
        env = dict(os.environ, UPDATE_STATE_DIR=str(self.root), EDGE_AGENT_BIN=str(self.agent), EDGE_NATIVE_BIN=str(self.native))
        return subprocess.run(['sh', str(GUARD)], env=env, capture_output=True, text=True)

    def assert_restored(self, code):
        self.assertEqual(self.agent.read_text(), 'previous-agent')
        self.assertEqual(self.native.read_text(), 'previous-native')
        state = json.loads(self.journal.read_text())
        self.assertEqual((state['state'], state['phase'], state['error_code']), ('rolled_back', 'complete', code))

    def test_interrupted_pair_restores_both(self):
        self.save(state='verifying', phase='installing')
        self.assertEqual(self.run_guard().returncode, 0)
        self.assert_restored('interrupted_install')

    def test_crash_loop_restores_both(self):
        self.save()
        for _ in range(3):
            self.assertEqual(self.run_guard().returncode, 0)
            self.assertEqual(self.agent.read_text(), 'candidate-agent')
        self.assertEqual(self.run_guard().returncode, 0)
        self.assert_restored('crash_loop')

    def test_missing_backup_refuses_start(self):
        self.save(phase='installing')
        (self.root / 'update-backups' / REQUEST / 'ai-edge-ingest-manager').unlink()
        self.assertNotEqual(self.run_guard().returncode, 0)
        self.assertEqual(self.agent.read_text(), 'candidate-agent')

    def test_invalid_journal_refuses_start(self):
        self.save(request_id='../../escape')
        self.assertNotEqual(self.run_guard().returncode, 0)

    def test_success_is_not_reverted(self):
        self.save(state='succeeded', starts=99)
        self.assertEqual(self.run_guard().returncode, 0)
        self.assertEqual(self.agent.read_text(), 'candidate-agent')


if __name__ == '__main__':
    unittest.main()
