import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class BootstrapTest(unittest.TestCase):
    def test_public_volume_excludes_private_keys_and_restart_preserves_identity(self):
        script = Path(__file__).resolve().parents[2] / 'deploy/identity/init-keys.sh'
        with tempfile.TemporaryDirectory() as directory:
            private = Path(directory) / 'private'
            public = Path(directory) / 'public'
            command = ['sh', script, private, public]
            environment = {key: value for key, value in os.environ.items() if not key.startswith('IMPORT_')}
            subprocess.run(command, env=environment, check=True)
            self.assertEqual([path.name for path in public.iterdir()], ['JWT_VERIFICATION_KEYS'])
            keys = {p.name: p.read_bytes() for p in private.iterdir()}
            self.assertEqual(set(keys), {'signer.pk8', 'MFA_ENCRYPTION_KEY', 'SOS_SIGNING_KEY'})
            self.assertNotEqual(keys['MFA_ENCRYPTION_KEY'], keys['SOS_SIGNING_KEY'])
            self.assertTrue(all((p.stat().st_mode & 0o077) == 0 for p in private.iterdir()))
            public_ring = (public / 'JWT_VERIFICATION_KEYS').read_bytes()
            subprocess.run(command, env=environment, check=True)
            self.assertTrue(public_ring == (public / 'JWT_VERIFICATION_KEYS').read_bytes())
            self.assertTrue(keys == {p.name: p.read_bytes() for p in private.iterdir()})
            (private / 'MFA_ENCRYPTION_KEY').unlink()
            self.assertNotEqual(subprocess.run(command, env=environment, capture_output=True).returncode, 0)
