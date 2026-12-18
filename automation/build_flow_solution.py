"""Build a stopped Dataverse cloud-flow solution for Microsoft PAC CLI import."""
import argparse
import copy
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET

from build_flow_package import API_NAMES, package_files, validate

ROOT = Path(__file__).resolve().parent
SOLUTION_NAME = "TestRunMorningSmokeAutomation"
LOGICAL_NAMES = {
    "shared_office365": "trs_testrun_outlook",
    "shared_slack": "trs_testrun_slack",
}


def write_xml(path, element):
    ET.indent(element, space="  ")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(ET.tostring(element, encoding="utf-8", xml_declaration=True))


def add(parent, name, text=None, **attributes):
    child = ET.SubElement(parent, name, attributes)
    if text is not None:
        child.text = str(text)
    return child


def source_tree(reference, api_url, folder):
    files = package_files(reference, api_url)
    flow_id = validate(files)
    wrapper = files[f"Microsoft.Flow/flows/{flow_id}/definition.json"]
    definition = copy.deepcopy(wrapper["properties"]["definition"])
    selected = wrapper["properties"]["connectionReferences"]
    connection_refs = {
        name: {
            "runtimeSource": "embedded",
            "connection": {"connectionReferenceLogicalName": LOGICAL_NAMES[name]},
            "api": {"name": name},
        }
        for name in selected
    }
    flow = {"schemaVersion": "1.0.0.0", "properties": {
        "connectionReferences": connection_refs, "definition": definition, "templateName": "",
    }}
    filename = "TestRunMorningBuildSmokes-" + flow_id.upper() + ".json"
    workflows = folder / "Workflows"
    workflows.mkdir(parents=True, exist_ok=True)
    (workflows / filename).write_text(json.dumps(flow, indent=2) + "\n")
    metadata = ET.Element("Workflow", {"WorkflowId": "{" + flow_id + "}", "Name": reference["name"],
        "Description": "Dedicated TestRun build email smoke automation."})
    add(metadata, "JsonFileName", "/Workflows/" + filename)
    for name, value in {
        "Type": 1, "Subprocess": 0, "Category": 5, "Mode": 0, "Scope": 4,
        "OnDemand": 0, "TriggerOnCreate": 0, "TriggerOnDelete": 0,
        "AsyncAutodelete": 0, "SyncWorkflowLogOnFailure": 0,
        "StateCode": 0, "StatusCode": 1, "RunAs": 1, "IsTransacted": 1,
        "IntroducedVersion": "1.0.0.0", "IsCustomizable": 1,
        "IsCustomProcessingStepAllowedForOtherPublishers": 1, "PrimaryEntity": "none",
    }.items():
        add(metadata, name, value)
    localized = add(metadata, "LocalizedNames")
    add(localized, "LocalizedName", languagecode="1033", description=reference["name"])
    write_xml(workflows / (filename + ".data.xml"), metadata)
    customizations = ET.Element("ImportExportXml")
    for name in ("Entities", "Roles", "Workflows", "FieldSecurityProfiles", "Templates", "EntityMaps",
                 "EntityRelationships", "OrganizationSettings", "optionsets", "Languages"):
        add(customizations, name)
    connections = add(customizations, "connectionreferences")
    for name, display in API_NAMES.items():
        if name not in selected:
            continue
        node = add(connections, "connectionreference", connectionreferencelogicalname=LOGICAL_NAMES[name])
        for field, value in {
            "connectionreferencedisplayname": "TestRun " + display,
            "connectorid": "/providers/Microsoft.PowerApps/apis/" + name,
            "description": "Dedicated TestRun automation connection reference.",
            "iscustomizable": 1, "promptingbehavior": 0, "statecode": 0, "statuscode": 1,
        }.items():
            add(node, field, value)
    write_xml(folder / "Other/Customizations.xml", customizations)
    solution = ET.Element("ImportExportXml", {"version": "9.2.0.0", "SolutionPackageVersion": "9.1",
        "languagecode": "1033", "generatedBy": "TestRun App"})
    manifest = add(solution, "SolutionManifest")
    add(manifest, "UniqueName", SOLUTION_NAME)
    localized = add(manifest, "LocalizedNames")
    add(localized, "LocalizedName", languagecode="1033", description="TestRun Morning Smoke Automation")
    descriptions = add(manifest, "Descriptions")
    add(descriptions, "Description", languagecode="1033", description="Dedicated TestRun build email automation.")
    add(manifest, "Version", "1.0.0.0")
    add(manifest, "Managed", 0)
    publisher = add(manifest, "Publisher")
    add(publisher, "UniqueName", "TestRunAutomation")
    localized = add(publisher, "LocalizedNames")
    add(localized, "LocalizedName", languagecode="1033", description="TestRun Automation")
    add(publisher, "CustomizationPrefix", "trs")
    add(publisher, "CustomizationOptionValuePrefix", 78210)
    components = add(manifest, "RootComponents")
    add(components, "RootComponent", type="29", id="{" + flow_id + "}", behavior="0")
    # As in Microsoft's exported cloud-flow solutions, referenced connections
    # are included in customizations and imported as workflow dependencies.
    add(manifest, "MissingDependencies")
    write_xml(folder / "Other/Solution.xml", solution)
    # PAC CLI creates the final ZIP and validates its source structure.
    return {"solution": SOLUTION_NAME, "flowId": flow_id, "folder": str(folder),
            "flowState": "Stopped", "credentialsIncluded": False,
            "connectionReferenceLogicalNames": {name: LOGICAL_NAMES[name] for name in selected}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference", type=Path, default=ROOT / "power-automate-flow.json")
    parser.add_argument("--deployment", type=Path, default=ROOT.parent / "build/email-smokes/deployment.json")
    parser.add_argument("--output", type=Path, default=ROOT.parent / "build/email-smokes/pac-solution")
    args = parser.parse_args()
    report = source_tree(json.loads(args.reference.read_text()),
                         json.loads(args.deployment.read_text())["apiUrl"], args.output)
    (args.output.parent / "pac-solution-source.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))
