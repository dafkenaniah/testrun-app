"""Publish only TestRun's Outlook flow using an ephemeral protected credential package."""
import argparse
from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

from build_flow_solution import source_tree
from deploy import Aws

ROOT = Path(__file__).resolve().parent
ENVIRONMENT = "https://orgd519f615.crm.dynamics.com"


def bound_intake_key(args, cli, environment, flow_id, api_url):
    if args.environment != ENVIRONMENT:
        raise ValueError("The existing credential is scoped to the Sony flow.")
    query = ET.Element("fetch")
    workflow = ET.SubElement(query, "entity", name="workflow")
    for field in ("workflowid", "clientdata"):
        ET.SubElement(workflow, "attribute", name=field)
    ET.SubElement(ET.SubElement(workflow, "filter"), "condition",
                  attribute="workflowid", operator="eq", value=flow_id)
    with tempfile.TemporaryDirectory(prefix="testrun-flow-readback-") as temporary:
        query_file = Path(temporary) / "flow.xml"
        ET.ElementTree(query).write(query_file, encoding="utf-8")
        result = subprocess.run([cli, "env", "fetch", "--environment", ENVIRONMENT,
            "--xmlFile", str(query_file)], env=environment, capture_output=True, text=True, timeout=45)
    if result.returncode:
        raise RuntimeError("Microsoft could not read back the existing TestRun flow.")
    try:
        row = next(line.lstrip() for line in result.stdout.splitlines() if line.lstrip().startswith(flow_id))
        properties = json.loads(row[row.index("{"):])["properties"]
        actions = properties["definition"]["actions"]
        protected = actions["Automation_key"]
        key = protected["inputs"]
        if (set(properties["connectionReferences"]) != {"shared_office365"} or
            actions["Status"]["inputs"]["uri"] != api_url.rstrip("/") + "/status" or
            set(protected["runtimeConfiguration"]["secureData"]["properties"]) != {"inputs", "outputs"} or
            not isinstance(key, str) or not key.isalnum() or not 32 <= len(key) <= 128):
            raise ValueError()
    except (StopIteration, KeyError, TypeError, ValueError):
        raise RuntimeError("The existing Outlook flow does not contain a protected intake key.") from None

    target = urlsplit(api_url)
    connection = HTTPSConnection(target.hostname, port=target.port, timeout=15)
    try:
        connection.request("GET", "/status", headers={"x-testrun-key": key})
        result = connection.getresponse()
        if result.status != 200 or json.loads(result.read(65536)).get("enabled") is not False:
            raise RuntimeError("The saved key could not verify the disabled TestRun coordinator.")
    finally:
        connection.close()
    return key


def publish(args):
    deployment = json.loads((args.build / "deployment.json").read_text())
    settings = json.loads(args.settings.read_text())
    references = settings.get("ConnectionReferences") or []
    if len(references) != 1 or references[0].get("LogicalName") != "trs_testrun_outlook":
        raise ValueError("The verified TestRun Outlook connection is required.")
    key = None
    if not getattr(args, "reuse_flow_key", False):
        aws = Aws(args.aws, args.profile)
        if aws.call("sts", "get-caller-identity")["Account"] != "563535445231":
            raise ValueError("Unexpected deployment account.")
        key = json.loads(aws.call("secretsmanager", "get-secret-value",
            secret_id="testrun-automation/ingest")["SecretString"])["key"]
        if not isinstance(key, str) or not key.isalnum() or not 32 <= len(key) <= 128:
            raise ValueError("Invalid managed intake credential.")
    cli_root = Path.home() / ".local/share/testrun-power-cli"
    cli = str(cli_root / "tools/pac")
    environment = dict(os.environ, DOTNET_ROOT=str(cli_root / "dotnet"),
                       DOTNET_CLI_TELEMETRY_OPTOUT="1")
    environment["PATH"] = str(cli_root / "dotnet") + ":" + environment["PATH"]
    with tempfile.TemporaryDirectory(prefix="testrun-private-flow-") as temporary:
        private = Path(temporary)
        private.chmod(0o700)
        report = source_tree(json.loads((ROOT / "power-automate-flow-aws.json").read_text()),
                             deployment["apiUrl"], private / "solution")
        if key is None:
            key = bound_intake_key(args, cli, environment, report["flowId"], deployment["apiUrl"])
        workflows = private / "solution/Workflows"
        flow_path = next(path for path in workflows.glob("*.json") if not path.name.endswith(".data.xml"))
        flow = json.loads(flow_path.read_text())
        protected = flow["properties"]["definition"]["actions"]["Automation_key"]
        if protected["runtimeConfiguration"]["secureData"]["properties"] != ["inputs", "outputs"]:
            raise ValueError("Flow credential protection is missing.")
        protected["inputs"] = key
        flow_path.write_text(json.dumps(flow, indent=2) + "\n")
        flow_path.chmod(0o600)
        if args.activate:
            metadata_path = next(workflows.glob("*.data.xml"))
            metadata = ET.parse(metadata_path)
            metadata.getroot().find("StateCode").text = "1"
            metadata.getroot().find("StatusCode").text = "2"
            metadata.write(metadata_path, encoding="utf-8", xml_declaration=True)
        package = private / "TestRun-Outlook-Private.zip"
        result = subprocess.run([cli, "solution", "pack", "--zipfile", str(package),
            "--folder", str(private / "solution"), "--packagetype", "Unmanaged"],
            env=environment, capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError("Microsoft could not pack the private TestRun flow.")
        package.chmod(0o600)
        command = [cli, "solution", "import", "--environment", args.environment,
                   "--path", str(package), "--settings-file", str(args.settings),
                   "--async", "--max-async-wait-time", "5"]
        if args.activate:
            command.append("--activate-plugins")
        print("Publishing the Outlook-only TestRun flow; the temporary credential package stays private.",
              flush=True)
        process = subprocess.Popen(command, env=environment, stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, text=True)
        errors = []
        for line in process.stdout:
            if line.strip().startswith("Error:"):
                errors.append(line.strip().replace(key, "[private credential]")[:500])
        code = process.wait()
        if code:
            for error in errors:
                print(error)
            raise RuntimeError("Microsoft rejected TestRun flow publishing; AWS creation remains disabled.")
    print(json.dumps({"flowId": report["flowId"], "activationRequested": args.activate,
        "outlookConnectionBound": True, "managedKeyConfigured": True,
        "temporaryCredentialFilesRemoved": True, "awsAutomationEnabled": deployment["enabled"],
        "slackAppApproved": deployment.get("slackAppApproved", False)}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--aws", default="aws")
    parser.add_argument("--profile", default="testrun-automation-deployment")
    parser.add_argument("--build", type=Path, default=ROOT.parent / "build/email-smokes")
    parser.add_argument("--settings", type=Path,
                        default=ROOT.parent / "build/email-smokes/pac-deployment-settings.outlook.json")
    parser.add_argument("--environment", default=ENVIRONMENT)
    parser.add_argument("--activate", action="store_true")
    parser.add_argument("--reuse-flow-key", action="store_true",
                        help="Reuse this flow's protected key after verifying the coordinator is disabled.")
    publish(parser.parse_args())
