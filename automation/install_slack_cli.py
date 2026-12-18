"""Install the pinned Slack CLI in its own AWS directory; never enroll credentials."""
import argparse
import json
from pathlib import Path
import shlex

from deploy import Aws

VERSION = "4.14.0"
INSTANCE = "i-00070355d973ddb9c"
DESTINATION = "/opt/testrun-slack-cli"
ARCHIVE_SHA256 = "180a564df41ba1de5c98f62b5470ea101e83ba6eae46dfdbf231b10ff42e66d4"


def install(aws, instance):
    wrapper = (
        "#!/bin/sh\n"
        f'exec {DESTINATION}/bin/slack --config-dir {DESTINATION}/config "$@"\n'
    )
    commands = [
        "set -eu",
        f"install -d -m 0755 {DESTINATION}/bin",
        f"install -d -m 0700 {DESTINATION}/config",
        f"curl -fsSL --connect-timeout 10 --max-time 30 https://downloads.slack-edge.com/slack-cli/slack_cli_{VERSION}_linux_amd64.tar.gz"
        f" -o {DESTINATION}/slack-cli.tar.gz",
        f'printf "%s  %s\\n" {ARCHIVE_SHA256} {DESTINATION}/slack-cli.tar.gz | sha256sum --check --status',
        f"tar --no-same-owner -xzf {DESTINATION}/slack-cli.tar.gz -C {DESTINATION}",
        f"chmod 0755 {DESTINATION}/bin/slack",
        f"printf %s {shlex.quote(wrapper)} > {DESTINATION}/launcher",
        f"chmod 0755 {DESTINATION}/launcher",
        f"mv -Tf {DESTINATION}/launcher /usr/local/bin/testrun-slack",
        "timeout 20 runuser --login root --command '/usr/local/bin/testrun-slack --skip-update --no-color version'",
    ]
    return aws.call("ssm", "send-command", instance_ids=[instance],
        document_name="AWS-RunShellScript",
        comment="Verify TestRun Slack CLI with a dedicated configuration directory",
        parameters={"commands": commands, "executionTimeout": ["60"]}, timeout_seconds=90)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--aws", default="aws")
    parser.add_argument("--profile", default="testrun-automation-deployment")
    parser.add_argument("--instance", default=INSTANCE)
    args = parser.parse_args()
    result = install(Aws(args.aws, args.profile), args.instance)
    path = Path(__file__).resolve().parent.parent / "build/email-smokes/slack-cli-aws-install.json"
    status = json.loads(path.read_text()) if path.exists() else {}
    status.update(commandId=result["Command"]["CommandId"], instanceId=args.instance,
        cliVersion=VERSION, status="Pending", binaryPath=DESTINATION + "/bin/slack",
        configPath=DESTINATION + "/config", notificationAppEnabled=False)
    path.write_text(json.dumps(status, indent=2) + "\n")
    print(json.dumps({"commandId": status["commandId"], "instanceId": args.instance, "status": "Pending"}))
