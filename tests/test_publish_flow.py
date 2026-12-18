"""Private workflow publication removes credential artifacts on success and failure."""
import io
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "automation"))
import publish_flow


class PublicationTests(unittest.TestCase):
    def check_publication(self, failure=False):
        key = "x" * 48
        private_directories = []
        published_commands = []
        class Aws:
            def __init__(self, *_):
                pass
            def call(self, service, operation, **kwargs):
                if operation == "get-caller-identity":
                    return {"Account": "563535445231"}
                return {"SecretString": json.dumps({"key": key})}
        def pack(command, **kwargs):
            package = Path(command[command.index("--zipfile") + 1])
            private_directories.append(package.parent)
            self.assertEqual(package.parent.stat().st_mode & 0o777, 0o700)
            definition_path = next((package.parent / "solution/Workflows").glob("*.json"))
            value = json.loads(definition_path.read_text())
            protected = value["properties"]["definition"]["actions"]["Automation_key"]
            self.assertEqual(protected["inputs"], key)
            self.assertEqual(protected["runtimeConfiguration"]["secureData"]["properties"],
                             ["inputs", "outputs"])
            package.write_bytes(b"private package fixture")
            return SimpleNamespace(returncode=0)
        def process(command, **kwargs):
            published_commands.append(command)
            self.assertNotIn(key, " ".join(command))
            self.assertNotIn("--publish-changes", command)
            self.assertEqual(Path(command[command.index("--path") + 1]).stat().st_mode & 0o777, 0o600)
            return SimpleNamespace(stdout=io.StringIO("Error: echoed " + key + "\n" if failure else ""),
                                   wait=lambda: 1 if failure else 0)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "deployment.json").write_text(json.dumps({
                "apiUrl": "https://7u4hgm87xd.execute-api.us-west-2.amazonaws.com", "enabled": False}))
            settings = root / "settings.json"
            settings.write_text(json.dumps({"ConnectionReferences": [
                {"LogicalName": "trs_testrun_outlook", "ConnectionId": "fixture"}]}))
            args = SimpleNamespace(build=root, settings=settings, aws="aws", profile="fixture",
                                   activate=True, environment="https://orgd519f615.crm.dynamics.com")
            output = io.StringIO()
            with patch.object(publish_flow, "Aws", Aws), \
                    patch.object(publish_flow.subprocess, "run", side_effect=pack), \
                    patch.object(publish_flow.subprocess, "Popen", side_effect=process), \
                    patch("sys.stdout", new=output):
                if failure:
                    with self.assertRaises(RuntimeError):
                        publish_flow.publish(args)
                else:
                    publish_flow.publish(args)
            self.assertNotIn(key, output.getvalue())
            self.assertTrue(published_commands)
            self.assertTrue(all(not path.exists() for path in private_directories))

    def test_success_keeps_key_private_and_removes_temporary_package(self):
        self.check_publication()

    def test_provider_failure_redacts_key_and_removes_temporary_package(self):
        self.check_publication(failure=True)


if __name__ == "__main__":
    unittest.main()
