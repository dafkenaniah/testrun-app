"""Validate, publish and verify a TestRun RMI patch without logging secrets."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import time
import urllib.request
import urllib.error
from zipfile import ZipFile

BASE = "https://d2g6ecyqtt65xu.cloudfront.net"
IDENTITIES = {"playstation-qa-automation-suite": ["playstation-qa-automation-suite", "testrun-app", "test-run-app"],
              "testrun-app-mac": ["testrun-app-mac", "TestRun Mac"]}


def plan(identity, route="/patches/plan"):
    import urllib.parse
    with urllib.request.urlopen(BASE + route + "?" + urllib.parse.urlencode(
            {"appId": identity, "installed": "", "nonce": time.time_ns()}), timeout=30) as response:
        return json.load(response)


def main(args):
    data = args.bundle.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    with ZipFile(args.bundle) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names)) and not any("\\" in name or
            name.startswith("/") or ".." in name.split("/") for name in names)
        manifest = json.loads(archive.read("patch.json"))
        identity = manifest["target"]["appId"]
        assert identity in IDENTITIES and manifest["schemaVersion"] == 1
        expected = {"patch.json"}
        prefix = "Resources/" if identity == "testrun-app-mac" else "resources/"
        for operation in manifest["operations"]:
            assert operation["type"] == "copy" and operation["to"].startswith(prefix)
            assert ".." not in operation["to"].split("/") and "\\" not in operation["to"]
            payload = archive.read(operation["from"])
            assert len(payload) == operation["size"] and hashlib.sha256(payload).hexdigest() == operation["sha256"]
            expected.add(operation["from"])
        assert set(names) == expected
    before = plan(identity)
    assert not any(record["patchId"] == manifest["patchId"] or record["sequence"] >= manifest["sequence"]
                   for record in before["allPatches"])
    if before["allPatches"]:
        assert before["allPatches"][-1]["patchId"] in manifest["requiredPatchIds"]
    else:
        assert manifest["requiredPatchIds"] == []
    result = {"patchId": manifest["patchId"], "target": identity, "version": manifest["version"],
              "sha256": digest, "bytes": len(data), "operations": len(manifest["operations"]),
              "published": False, "durableBackupVerified": False}
    if args.publish:
        deployment = json.loads(args.deployment_file.read_text(encoding="utf-8-sig"))
        token = deployment["patchAdminToken"]
        body = json.dumps({"manifest": manifest, "bundleBase64": base64.b64encode(data).decode(),
                           "sha256": digest}).encode()
        request = urllib.request.Request(BASE + "/patches/upload", data=body, method="POST",
            headers={"Content-Type": "application/json", "x-patch-token": token})
        try:
            with urllib.request.urlopen(request, timeout=300) as response:
                acknowledgement = json.load(response)
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"Upload returned HTTP {error.code}; check catalog before retrying.") from None
        assert acknowledgement.get("ok")
        routes = []
        for alias in IDENTITIES[identity]:
            for route in ["/patches/plan", "/api/patches/plan"]:
                current = plan(alias, route)
                record = next(row for row in current["allPatches"] if row["patchId"] == manifest["patchId"])
                assert current["latestPatchId"] == manifest["patchId"]
                assert record["sha256"] == digest and record["size"] == len(data)
                assert record["requiredPatchIds"] == manifest["requiredPatchIds"]
                routes.append({"identity": alias, "route": route})
        with urllib.request.urlopen(BASE + record["downloadPath"] + "?nonce=" + str(time.time_ns()), timeout=180) as response:
            remote = response.read()
        assert len(remote) == len(data) and hashlib.sha256(remote).hexdigest() == digest
        result.update(published=True, hostedDownloadVerified=True, routes=routes)
    args.receipt.parent.mkdir(parents=True, exist_ok=True)
    args.receipt.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--publish", action="store_true")
    parser.add_argument("--deployment-file", type=Path)
    parser.add_argument("--receipt", type=Path, required=True)
    args = parser.parse_args()
    if args.publish and not args.deployment_file:
        parser.error("--deployment-file is required for publication")
    main(args)
