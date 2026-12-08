"""Regression tests for recovery secret provisioning."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from dotenv import dotenv_values
from infisical_sync import DISABLED, FIXED, REQUIRED, persist, validate


def fixture():
    values = dict.fromkeys(REQUIRED, "test-value")
    values.update(FIXED)
    values.update(dict.fromkeys(DISABLED, "false"))
    values.update(PHOTOINTEL_IMAGE="photointel-recovery:" + "a" * 40,
                  PHOTOINTEL_RECOVERY_PORT="18081")
    return values


class RecoveryTests(unittest.TestCase):
    def test_contract(self):
        validate(fixture())

    def test_missing_and_extra(self):
        for change in ("missing", "extra"):
            values = fixture()
            if change == "missing":
                del values["APP_DATABASE_URL"]
            else:
                values["UNKNOWN"] = "value"
            with self.assertRaises(ValueError):
                validate(values)

    def test_disabled_features(self):
        for key in DISABLED:
            with self.subTest(key=key):
                values = fixture()
                values[key] = "true"
                with self.assertRaises(ValueError):
                    validate(values)

    def test_atomic_persistence(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / ".env.runtime"
            values = fixture()
            values["ACCESS_ALLOWED_EMAILS"] = '["test@example.com"]'
            values["BRIDGE_TOKEN_PEPPER"] = "test-$value#123"
            persist(values, target)
            self.assertEqual(dict(dotenv_values(target, interpolate=False)), values)
            self.assertEqual(target.stat().st_mode & 0o777, 0o600)
            original = target.read_bytes()
            values["GPU_ENABLED"] = "true"
            with self.assertRaises(ValueError):
                persist(values, target)
            self.assertEqual(target.read_bytes(), original)

    def test_replace_failure_preserves_original(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / ".env.runtime"
            target.write_text("original")
            with patch("infisical_sync.os.replace", side_effect=OSError):
                with self.assertRaises(OSError):
                    persist(fixture(), target)
            self.assertEqual(target.read_text(), "original")
            self.assertEqual(list(Path(directory).iterdir()), [target])


if __name__ == "__main__":
    unittest.main()
