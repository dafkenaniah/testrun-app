import importlib.util
import io
import json
from pathlib import Path
import plistlib
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

spec = importlib.util.spec_from_file_location(
    "mac_package", Path(__file__).resolve().parents[1] / "scripts/package-mac.py"
)
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)


class MacPackageTests(unittest.TestCase):
    def test_mac_executables_and_helpers_have_product_names(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "package.json").write_text(json.dumps({"version": "1.0.41"}))
            (root / "scripts").mkdir()
            (root / "docs").mkdir()
            for name in ["install-mac.command", "mac-entitlements.plist"]:
                (root / "scripts" / name).write_text("fixture")
            (root / "docs/MAC-INSTALL.md").write_text("fixture")
            electron = root / "electron.zip"
            with zipfile.ZipFile(electron, "w") as archive:
                for app_name, identifier, prefix in [
                    ("Electron", "com.github.Electron", "Electron.app"),
                    ("Electron Helper (Renderer)", "com.github.Electron.helper.renderer",
                     "Electron.app/Contents/Frameworks/Electron Helper (Renderer).app"),
                ]:
                    archive.writestr(prefix + "/Contents/Info.plist", plistlib.dumps({
                        "CFBundleExecutable": app_name, "CFBundleIdentifier": identifier
                    }))
                    entry = zipfile.ZipInfo(prefix + "/Contents/MacOS/" + app_name)
                    entry.external_attr = 0o100755 << 16
                    archive.writestr(entry, b"fixture executable")
            runtime = root / "runtime.tar.gz"
            with tarfile.open(runtime, "w:gz"):
                pass
            asar = root / "app.asar"
            asar.write_bytes(b"fixture archive")
            with patch.object(package, "ROOT", root), \
                    patch.object(package, "CACHE", root / "cache"), \
                    patch.object(package, "runtime_asset", return_value=(runtime, "fixture")), \
                    patch.object(package, "dependency_files", return_value={}):
                package.package("arm64", electron, asar)
            with zipfile.ZipFile(root / "dist/TestRun-App-1.0.41-mac-arm64.zip") as archive:
                prefix = "TestRun App.app/Contents"
                main = plistlib.loads(archive.read(prefix + "/Info.plist"))
                self.assertEqual(main["CFBundleExecutable"], "TestRun App")
                self.assertIn(prefix + "/MacOS/TestRun App", archive.namelist())
                self.assertNotIn(prefix + "/MacOS/Electron", archive.namelist())
                helper = prefix + "/Frameworks/TestRun App Helper (Renderer).app/Contents"
                info = plistlib.loads(archive.read(helper + "/Info.plist"))
                self.assertEqual(info["CFBundleExecutable"], "TestRun App Helper (Renderer)")
                self.assertEqual(info["CFBundleIdentifier"],
                                 "com.playstation.qa-automation-suite.helper.renderer")
                self.assertIn(helper + "/MacOS/TestRun App Helper (Renderer)", archive.namelist())

    def test_ssd_metadata_is_not_loaded_as_a_python_wheel(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory)
            wheels = cache / "wheels"
            wheels.mkdir()
            with zipfile.ZipFile(wheels / "fixture-py3-none-any.whl", "w") as wheel:
                wheel.writestr("fixture/__init__.py", "VALUE = 42\n")
            (wheels / "._fixture-py3-none-any.whl").write_bytes(b"AppleDouble metadata")
            archive = cache / "yaml.tar.gz"
            with tarfile.open(archive, "w:gz") as output:
                data = b"VALUE = 42\n"
                member = tarfile.TarInfo("PyYAML/lib/yaml/__init__.py")
                member.size = len(data)
                output.addfile(member, io.BytesIO(data))
            with patch.object(package, "CACHE", cache), \
                    patch.object(package.subprocess, "run"), \
                    patch.object(package, "read_json", return_value={
                        "urls": [{"packagetype": "sdist", "url": "fixture",
                                  "filename": "yaml.tar.gz", "digests": {"sha256": "fixture"}}]
                    }), \
                    patch.object(package, "download", return_value=archive):
                files = package.dependency_files()
            self.assertEqual(files["fixture/__init__.py"], b"VALUE = 42\n")
            self.assertIn("yaml/__init__.py", files)
            self.assertFalse(any(name.startswith("._") for name in files))


if __name__ == "__main__":
    unittest.main()
