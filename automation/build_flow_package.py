"""Assemble a Power Automate legacy package with selectable Outlook/Slack connections.

The package layout and resource maps match exported non-solution cloud flows.
Microsoft's tenant-side import and connection consent still require the owner.
No credential is embedded; the owner sets one protected Compose input after import.
"""
import argparse
import copy
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
import uuid
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent
PLACEHOLDER = "PASTE_THE_TESTRUN_AUTOMATION_KEY_HERE"
API_NAMES = {"shared_office365": "Office 365 Outlook", "shared_slack": "Slack"}


def actions(value):
    """Visit nested control actions without interpreting mail or expressions."""
    if isinstance(value, dict):
        if "type" in value and ("inputs" in value or "actions" in value):
            yield value
        for child in value.values():
            yield from actions(child)
    elif isinstance(value, list):
        for child in value:
            yield from actions(child)


def package_files(reference, api_url):
    parsed = urlsplit(api_url)
    if (parsed.scheme != "https" or not parsed.hostname or
        not re.fullmatch(r"[a-z0-9]+\.execute-api\.us-west-2\.amazonaws\.com", parsed.hostname) or
        parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in {"", "/"}):
        raise ValueError("Use the deployed TestRun coordinator HTTPS address.")
    api_url = api_url.rstrip("/")
    identifier = lambda text: str(uuid.uuid5(uuid.NAMESPACE_URL, api_url + "/" + text))
    flow_id = identifier("morning-smokes-flow")
    prefix = f"Microsoft.Flow/flows/{flow_id}/"
    definition = copy.deepcopy(reference["definition"])
    definition["parameters"] = {
        "$connections": {"type": "Object", "defaultValue": {}},
        "$authentication": {"type": "SecureObject", "defaultValue": {}},
    }
    for action in actions(definition["actions"]):
        if action["type"] == "Http":
            uri = action["inputs"]["uri"]
            match = re.fullmatch(r"@concat\(parameters\('ApiUrl'\), '(/[^']+)'\)", uri)
            if not match:
                raise ValueError("Unexpected HTTP destination in the flow reference.")
            action["inputs"]["uri"] = api_url + match.group(1)
            action["inputs"]["headers"]["x-testrun-key"] = "@outputs('Automation_key')"
        elif action["type"] == "OpenApiConnection":
            action["inputs"]["authentication"] = "@parameters('$authentication')"
    definition["actions"] = {
        "Automation_key": {
            "type": "Compose", "inputs": PLACEHOLDER, "runAfter": {},
            "description": "Paste the key copied by Copy Power Automate Key.command. Secure Inputs and Outputs are enabled.",
            "runtimeConfiguration": {"secureData": {"properties": ["inputs", "outputs"]}},
        },
        **definition["actions"],
    }
    definition["actions"]["Status"]["runAfter"] = {"Automation_key": ["Succeeded"]}
    dependencies, resources, api_map, connection_map, references = [], {}, {}, {}, {}
    declared = set(reference["connectionReferences"])
    if not declared or not declared.issubset(API_NAMES):
        raise ValueError("Only the declared Outlook and approved delivery connections are allowed.")
    for name, display in API_NAMES.items():
        if name not in declared:
            continue
        api_id, connection_id = identifier(name + "/api"), identifier(name + "/connection")
        dependencies.extend((api_id, connection_id))
        api_map[name], connection_map[name] = api_id, connection_id
        provider = "/providers/Microsoft.PowerApps/apis/" + name
        resources[api_id] = {
            "id": provider, "name": name, "type": "Microsoft.PowerApps/apis",
            "suggestedCreationType": "Existing", "details": {"displayName": display},
            "configurableBy": "System", "hierarchy": "Child", "dependsOn": [],
        }
        resources[connection_id] = {
            "type": "Microsoft.PowerApps/apis/connections", "suggestedCreationType": "Existing",
            "creationType": "Existing", "details": {"displayName": f"Your {display} connection"},
            "configurableBy": "User", "hierarchy": "Child", "dependsOn": [api_id],
        }
        references[name] = {
            "connectionName": name.replace("_", "-") + "-" + connection_id,
            "source": "Embedded", "id": provider, "tier": "NotSpecified",
        }
    resources[flow_id] = {
        "type": "Microsoft.Flow/flows", "suggestedCreationType": "New",
        "creationType": "Existing, New, Update", "details": {"displayName": reference["name"]},
        "configurableBy": "User", "hierarchy": "Root", "dependsOn": dependencies,
    }
    manifest = {
        "schema": "1.0", "details": {
            "displayName": reference["name"],
            "description": "MLB27 build email smoke automation, 8–10 AM Pacific, with a dedicated TestRun relay.",
            "createdTime": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "packageTelemetryId": identifier("package-telemetry"),
            "creator": "TestRun App", "sourceEnvironment": "",
        }, "resources": resources,
    }
    wrapper = {
        "name": flow_id, "id": "/providers/Microsoft.Flow/flows/" + flow_id, "type": "Microsoft.Flow/flows",
        "properties": {
            "apiId": "/providers/Microsoft.PowerApps/apis/shared_logicflows", "displayName": reference["name"],
            "definition": definition, "connectionReferences": references,
            "flowFailureAlertSubscribed": True, "isManaged": False,
        },
    }
    return {
        "manifest.json": manifest,
        "Microsoft.Flow/flows/manifest.json": {"packageSchemaVersion": "1.0", "flowAssets": {"assetPaths": [flow_id]}},
        prefix + "definition.json": wrapper,
        prefix + "apisMap.json": api_map,
        prefix + "connectionsMap.json": connection_map,
    }


def validate(files):
    manifest = files["manifest.json"]
    roots = [key for key, value in manifest["resources"].items() if value["type"] == "Microsoft.Flow/flows"]
    if len(roots) != 1:
        raise ValueError("Exactly one flow must be included.")
    flow_id = roots[0]
    prefix = f"Microsoft.Flow/flows/{flow_id}/"
    if len(files) != 5 or files["Microsoft.Flow/flows/manifest.json"]["flowAssets"]["assetPaths"] != [flow_id]:
        raise ValueError("Flow asset paths do not match.")
    for value in manifest["resources"].values():
        if any(dependency not in manifest["resources"] for dependency in value["dependsOn"]):
            raise ValueError("An import dependency is missing.")
    wrapper = files[prefix + "definition.json"]
    for name, reference in wrapper["properties"]["connectionReferences"].items():
        if name not in API_NAMES or reference["source"] != "Embedded":
            raise ValueError("An unrelated connection is included.")
        connection = manifest["resources"][files[prefix + "connectionsMap.json"][name]]
        if connection["configurableBy"] != "User" or connection["suggestedCreationType"] != "Existing":
            raise ValueError("The owner must choose their own connection.")
    definition = wrapper["properties"]["definition"]
    key = definition["actions"]["Automation_key"]
    if key["inputs"] != PLACEHOLDER or key["runtimeConfiguration"]["secureData"]["properties"] != ["inputs", "outputs"]:
        raise ValueError("A real credential or unprotected key is included.")
    if definition["actions"]["Status"]["runAfter"] != {"Automation_key": ["Succeeded"]}:
        raise ValueError("Status must wait for its protected setup input.")
    for action in actions(definition["actions"]):
        if action["type"] == "Http" and (
            action["inputs"]["headers"].get("x-testrun-key") != "@outputs('Automation_key')" or
            action["inputs"].get("retryPolicy") != {"type": "none"}):
            raise ValueError("Unexpected HTTP credential or retry policy.")
        if action["type"] == "OpenApiConnection" and action["inputs"]["host"]["operationId"] == "PostMessage_V2":
            if action["inputs"].get("retryPolicy") != {"type": "none"}:
                raise ValueError("Slack posts must not automatically retry.")
    return flow_id


def build(args):
    reference = json.loads(args.reference.read_text())
    deployed = json.loads(args.deployment.read_text())
    files = package_files(reference, deployed["apiUrl"])
    flow_id = validate(files)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(args.output, "w", ZIP_DEFLATED) as archive:
        for name, value in sorted(files.items()):
            archive.writestr(name, json.dumps(value, indent=2) + "\n")
    with ZipFile(args.output) as archive:
        validate({name: json.loads(archive.read(name)) for name in archive.namelist()})
    report = {
        "schemaVersion": 1, "package": str(args.output), "sha256": hashlib.sha256(args.output.read_bytes()).hexdigest(),
        "flowId": flow_id, "files": 5, "realCredentialsIncluded": False,
        "layoutValidated": True, "tenantImportVerified": False, "connectionsBound": False,
    }
    args.output.with_suffix(".verification.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference", type=Path, default=ROOT / "power-automate-flow.json")
    parser.add_argument("--deployment", type=Path, default=ROOT.parent / "build/email-smokes/deployment.json")
    parser.add_argument("--output", type=Path, default=ROOT.parent / "build/email-smokes/TestRun-Morning-Smokes-Import.zip")
    build(parser.parse_args())
