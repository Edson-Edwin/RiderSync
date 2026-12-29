import io
import json
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from five_riders import frames, receive


class PeerChecks(unittest.TestCase):
    def setUp(self):
        self.at = datetime.now(timezone.utc)
        self.row = ["b", self.at.isoformat(), 10, 76, 35, 90, 7]
        self.sent = {"b": [(self.at, 1)]}

    def test_frames(self):
        for payload in (self.row, [self.row]):
            self.assertEqual(frames(b"data: " + json.dumps(payload).encode()), [self.row])
        self.assertEqual(frames(b"data: {}\n"), [])

    def test_missing_fix_with_live_pulses_times_out(self):
        for first in (b"data: {}", b"data: " + json.dumps(self.row).encode()):
            stream = io.BytesIO(first + b"\nevent: pulse\ndata: {}\n")
            with patch("five_riders.monotonic", side_effect=[2, 3, 4, 5]), self.assertRaisesRegex(
                    RuntimeError, "timed out"):
                receive(stream, "a", ["a", "b"], 2, self.sent, 4)
