"""Deploy the isolated AWS coordinator without editing the ROI ledger or capacity."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import time

from inbound_mail import RULE_NAME, valid_route

ROOT = Path(__file__).resolve().parent
BUCKET = "mlb-roi-dashboard-563535445231-us-west-2"
STACK = "testrun-email-smokes"


class Aws:
    def __init__(self, executable, profile):
        self.executable, self.profile = executable, profile

    def call(self, service, operation, destination_file=None, **values):
        args = [self.executable, service, operation, "--profile", self.profile, "--region", "us-west-2", "--output", "json"]
        for key, value in values.items():
            args.append("--" + key.replace("_", "-"))
            if isinstance(value, (dict, list)):
                args.append(json.dumps(value))
            else:
                args.append(str(value))
        if destination_file is not None:
            args.append(str(destination_file))
        result = subprocess.run(args, capture_output=True, text=True)
        if result.returncode:
            # CLI output has no payload or secrets for these bounded operations.
            raise RuntimeError(f"AWS {service}/{operation} failed: " + result.stderr.strip()[:600])
        return json.loads(result.stdout) if result.stdout.strip() else {}


def preflight_mail(aws, recipient, rule_set, existing):
    if not valid_route(recipient, rule_set):
        raise ValueError("Provide an approved receiving address and the existing SES rule set name.")
    active = aws.call("ses", "describe-active-receipt-rule-set")
    if active.get("Metadata", {}).get("Name") != rule_set:
        raise ValueError("The designated SES rule set is not active. No rule set was changed.")
    known = existing.get("MailRuleSet") == rule_set and existing.get("MailRecipient") == recipient
    if any(not (known and rule.get("Name") == RULE_NAME) and
           (rule.get("Name") == RULE_NAME or recipient in map(str.lower, rule.get("Recipients", [])))
           for rule in active.get("Rules", [])):
        raise ValueError("The recipient or rule name is already in use in the active SES rule set.")
    domain = recipient.rsplit("@", 1)[1]
    identity = aws.call("sesv2", "get-email-identity", email_identity=domain)
    if identity.get("IdentityType") != "DOMAIN" or identity.get("VerificationStatus") != "SUCCESS":
        raise ValueError("The dedicated SES receiving domain must be verified in us-west-2.")
    mx = subprocess.run(["dig", "+time=3", "+tries=1", "+short", "MX", domain],
                        capture_output=True, text=True, check=True, timeout=8)
    hosts = {line.split()[-1].lower().rstrip(".") for line in mx.stdout.splitlines() if line.split()}
    if hosts != {"inbound-smtp.us-west-2.amazonaws.com"}:
        raise ValueError("The dedicated domain must already route mail to SES in us-west-2. No DNS was changed.")


def upload_release_file(aws, key, path, digest):
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError("Deployment package changed after build verification.")
    try:
        aws.call("s3api", "put-object", bucket=BUCKET, key=key, body=str(path),
                 server_side_encryption="AES256", metadata={"sha256": digest}, if_none_match="*")
    except RuntimeError as error:
        if "PreconditionFailed" not in str(error):
            raise
        with tempfile.TemporaryDirectory(prefix="testrun-verify-release-") as temporary:
            saved = Path(temporary) / path.name
            aws.call("s3api", "get-object", bucket=BUCKET, key=key, destination_file=saved)
            if hashlib.sha256(saved.read_bytes()).hexdigest() != digest:
                raise ValueError(f"Existing release file differs from {path.name}.") from None


def deploy(args):
    aws = Aws(args.aws, args.profile)
    identity = aws.call("sts", "get-caller-identity")
    if identity["Account"] != "563535445231":
        raise ValueError("Deployment account does not match the ROI account.")
    if aws.call("s3api", "get-bucket-versioning", bucket=BUCKET).get("Status") != "Enabled":
        raise ValueError("Versioned durable storage is required.")
    previous_pointer = {}
    pointer_etag = None
    # Preserve the separate CLI setup recovery archive across code releases.
    # Read failure on an existing pointer must not silently discard its metadata.
    pointers = aws.call("s3api", "list-objects-v2", bucket=BUCKET,
                       prefix="testrun-automation/recovery/current.json", max_keys=1)
    if any(item["Key"] == "testrun-automation/recovery/current.json"
           for item in pointers.get("Contents", [])):
        with tempfile.TemporaryDirectory(prefix="testrun-recovery-pointer-") as temporary:
            saved = Path(temporary) / "current.json"
            pointer_etag = aws.call("s3api", "get-object", bucket=BUCKET,
                key="testrun-automation/recovery/current.json", destination_file=saved)["ETag"]
            previous_pointer = json.loads(saved.read_text())
    receipt = json.loads((args.build / "build-receipt.json").read_text())
    generation = receipt["workerSha256"]
    prefix = "testrun-automation/recovery/" + generation + "/"
    uploads = {"worker.zip": receipt["workerSha256"], "intake.zip": receipt["intakeSha256"]}
    template = ROOT / "cloudformation.json"
    values = {"Bucket": BUCKET, "IntakeCodeKey": prefix + "intake.zip", "Enabled": "false",
              "WorkerMode": "relay", "WorkerRoleName": "mlb-roi-dashboard-role",
              "SlackDeliveryMode": "aws", "SlackAppApproved": "false", "MailRecipient": "", "MailRuleSet": ""}
    exists = True
    rule_name = None
    saved_parameters = {}
    try:
        existing = aws.call("cloudformation", "describe-stacks", stack_name=STACK)["Stacks"][0]
        saved_parameters = {value["ParameterKey"]: value["ParameterValue"] for value in existing.get("Parameters", [])}
        for name in ("Enabled", "WorkerMode", "WorkerRoleName", "SlackDeliveryMode",
                     "SlackAppApproved", "MailRecipient", "MailRuleSet"):
            values[name] = saved_parameters.get(name, values[name])
        resources = aws.call("cloudformation", "describe-stack-resources", stack_name=STACK)["StackResources"]
        rule_name = next((value["PhysicalResourceId"] for value in resources
                          if value["LogicalResourceId"] == "BobSchedule" and value["ResourceStatus"] != "DELETE_COMPLETE"), None)
    except RuntimeError as error:
        if "does not exist" not in str(error):
            raise
        exists = False
    if args.enabled is not None:
        values["Enabled"] = args.enabled
    if args.slack_delivery is not None:
        values["SlackDeliveryMode"] = args.slack_delivery
    if args.mail_recipient or args.mail_rule_set:
        if not args.mail_recipient or not args.mail_rule_set:
            raise ValueError("Provide the approved recipient and its active SES rule set together.")
        values.update(MailRecipient=args.mail_recipient, MailRuleSet=args.mail_rule_set)
    recipient, mail_rule_set = values["MailRecipient"], values["MailRuleSet"]
    enabled = values["Enabled"] == "true"
    if recipient:
        preflight_mail(aws, recipient, mail_rule_set, saved_parameters)
        same_route = (recipient == saved_parameters.get("MailRecipient") and
                      mail_rule_set == saved_parameters.get("MailRuleSet"))
        if enabled and not same_route:
            raise ValueError("Deploy the new redirect disabled and verify an actual redirected notice before enabling.")
        if enabled and saved_parameters.get("Enabled") != "true":
            from notifications import local_time
            day = local_time({"timezone": "America/Los_Angeles"}).date().isoformat()
            with tempfile.TemporaryDirectory(prefix="testrun-mail-preflight-") as temporary:
                proof = Path(temporary) / "captured.json"
                try:
                    aws.call("s3api", "get-object", bucket=BUCKET,
                        key=f"testrun-automation/state/mail/{day}.json", destination_file=proof)
                except RuntimeError as error:
                    raise ValueError("No authenticated build redirect was captured from today's mail.") from error
                sample = json.loads(proof.read_text())
                if sample.get("recipient") != recipient or sample.get("job", {}).get("runDate") != day:
                    raise ValueError("The captured notice is from another route or day.")
    for name, digest in uploads.items():
        upload_release_file(aws, prefix + name, args.build / name, digest)
    upload_release_file(aws, prefix + "cloudformation.json", template, hashlib.sha256(template.read_bytes()).hexdigest())
    parameters = [{"ParameterKey": name, "ParameterValue": value} for name, value in values.items()]
    operation = "update-stack" if exists else "create-stack"
    if rule_name:
        # Freeze only this named code watchdog during a planned rollout. Its
        # previous pointer must not revert the new code before pointer commit.
        aws.call("events", "disable-rule", name=rule_name)
    try:
        aws.call("cloudformation", operation, stack_name=STACK, template_body=template.read_text(),
                 parameters=parameters, capabilities=["CAPABILITY_IAM"])
    except RuntimeError as error:
        if "No updates are to be performed" not in str(error):
            if rule_name:
                aws.call("events", "enable-rule", name=rule_name)
            raise
    print(json.dumps({"event": "stack_deployment_started", "stack": STACK, "enabled": enabled}), flush=True)
    for _ in range(80):
        stack = aws.call("cloudformation", "describe-stacks", stack_name=STACK)["Stacks"][0]
        status = stack["StackStatus"]
        if status in {"CREATE_COMPLETE", "UPDATE_COMPLETE"}:
            break
        if status.endswith("FAILED") or "ROLLBACK" in status:
            events = aws.call("cloudformation", "describe-stack-events", stack_name=STACK)["StackEvents"]
            failures = [{"resource": e["LogicalResourceId"], "reason": e.get("ResourceStatusReason", "")}
                        for e in events if e["ResourceStatus"].endswith("FAILED")]
            raise RuntimeError("CloudFormation failed: " + json.dumps(failures[:5]))
        time.sleep(10)
    else:
        raise RuntimeError("Stack is still deploying; inspect it before any repeat.")
    outputs = {item["OutputKey"]: item["OutputValue"] for item in stack["Outputs"]}
    pointer = {"schemaVersion": 1, "workerKey": prefix + "worker.zip", "workerSha256": generation,
               "intakeKey": prefix + "intake.zip", "intakeSha256": receipt["intakeSha256"],
               "templateKey": prefix + "cloudformation.json", "stack": STACK, "enabled": enabled,
               "workerMode": values["WorkerMode"], "queueUrl": outputs["QueueUrl"], "apiUrl": outputs["ApiUrl"],
               "apiId": outputs["ApiId"], "intakeRoleArn": outputs["IntakeRoleArn"],
               "sharedBackend": receipt["sharedBackend"]}
    pointer.update(slackRoleArn=outputs["SlackRoleArn"], slackScheduleArn=outputs["SlackScheduleArn"],
        slackDeliveryMode=values["SlackDeliveryMode"], slackAppApproved=values["SlackAppApproved"] == "true")
    pointer.update(mailRecipient=recipient, mailRuleSet=mail_rule_set,
                   mailBucket=outputs.get("MailBucket", ""), mailScheduleArn=outputs.get("MailScheduleArn", ""))
    pointer.update({key: previous_pointer[key] for key in
                    ("setupKey", "setupSha256", "setupVersionId",
                     "cliSetupKey", "cliSetupSha256", "cliSetupVersionId") if key in previous_pointer})
    path = args.build / "deployment.json"
    path.write_text(json.dumps(pointer, indent=2) + "\n")
    condition = {"if_match": pointer_etag} if pointer_etag else {"if_none_match": "*"}
    version = aws.call("s3api", "put-object", bucket=BUCKET,
        key="testrun-automation/recovery/current.json", body=str(path), server_side_encryption="AES256", **condition)
    pointer["recoveryPointerVersionId"] = version.get("VersionId")
    path.write_text(json.dumps(pointer, indent=2) + "\n")
    if rule_name:
        aws.call("events", "enable-rule", name=rule_name)
    print(json.dumps({"event": "coordinator_deployed", "apiUrl": outputs["ApiUrl"],
                      "enabled": enabled, "versionedRecovery": bool(version.get("VersionId"))}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--aws", default="aws")
    parser.add_argument("--profile", default="testrun-automation-deployment")
    parser.add_argument("--build", type=Path, default=ROOT.parent / "build/email-smokes")
    parser.add_argument("--enabled", choices=["true", "false"], help="Set smoke automation state.")
    parser.add_argument("--slack-delivery", choices=["off", "flow", "aws"], help="Set the Slack delivery mode.")
    parser.add_argument("--mail-recipient", help="Dedicated Sony-approved SES receiving address.")
    parser.add_argument("--mail-rule-set", help="Existing active SES rule set to add only the TestRun rule to.")
    deploy(parser.parse_args())
