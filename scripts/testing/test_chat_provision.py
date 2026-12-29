"""Exercise the local upgrade with an isolated database and no developer credentials."""
import os
from pathlib import Path
import tempfile
import unittest

from scripts.testing import benchmark_stack as bench


@unittest.skipUnless(os.getenv("RS_TEST_CHAT_UPGRADE") == "1", "requires local Docker and cached PostGIS")
class ChatProvision(unittest.TestCase):
    def test_old_cluster_and_repeat_provisioning(self):
        spec = bench.model("ridersync-", None, None)
        pg = spec["services"]["postgres"]
        # Existing volumes do not run new /docker-entrypoint-initdb.d files.
        pg["volumes"] = [v for v in pg["volumes"] if "init-chat.sql" not in v]
        with tempfile.TemporaryDirectory() as directory:
            stack = bench.Stack(Path(directory), spec)
            stack.require_fresh()
            try:
                stack.docker(*stack.compose, "up", "--no-build", "--pull", "never",
                             "--wait", "-d", "postgres", timeout=100)
                psql = [*stack.compose, "exec", "-T", "postgres", "psql", "-XAtq",
                        "-v", "ON_ERROR_STOP=1", "-U", "roadsync", "-d", "roadsync_db"]
                lookup = "SELECT datname FROM pg_database WHERE datname='chat_db'"
                self.assertEqual(stack.docker(*psql, stdin=lookup), "")
                script = (bench.ROOT / "DB/init-chat.sql").read_text()
                for _ in range(2):
                    stack.docker(*psql, stdin=script)
                    self.assertEqual(stack.docker(*psql, stdin=lookup), "chat_db")
                result = stack.docker(*stack.compose, "exec", "-T", "postgres", "sh", "-ec",
                    'PGPASSWORD="$CHAT_DB_PASSWORD" psql -XAtq -h 127.0.0.1 -U ridersync_chat -d chat_db',
                    stdin="SELECT current_user, current_setting('is_superuser'), "
                          "has_database_privilege('chat_db','CREATE')")
                self.assertEqual(result, "ridersync_chat|off|t")
            finally:
                stack.docker(*stack.compose, "down", "--volumes", "--timeout", "5")
                stack.require_fresh()
