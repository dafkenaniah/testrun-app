"""BOB restores the named TestRun coordinator and notification worker without posting."""
import base64
import hashlib
import json
import os
import re
from inbound_mail import RULE_NAME, valid_route

NAME = "testrun-email-smokes-intake"
SLACK_NAME = "testrun-email-smokes-slack"
BUCKET = "mlb-roi-dashboard-563535445231-us-west-2"
PREFIX = "testrun-automation/recovery/"


def check_and_repair(s3, client, name=NAME):
    if name not in {NAME, SLACK_NAME}:
        raise ValueError("Unapproved recovery function.")
    coordinator = name == NAME
    pointer = json.loads(s3.get_object(Bucket=BUCKET, Key=PREFIX + "current.json")["Body"].read())
    key, digest = pointer.get("intakeKey", ""), pointer.get("intakeSha256", "")
    if (pointer.get("schemaVersion") != 1 or not re.fullmatch(r"[a-f0-9]{64}", digest) or
        not key.startswith(PREFIX) or not re.fullmatch(r"[A-Za-z0-9/_.-]+", key) or ".." in key):
        raise ValueError("Invalid coordinator recovery pointer.")
    role = pointer.get("intakeRoleArn" if coordinator else "slackRoleArn", "")
    logical_role = "IntakeRole" if coordinator else "SlackRole"
    if not re.fullmatch(rf"arn:aws:iam::563535445231:role/testrun-email-smokes-{logical_role}-[A-Za-z0-9]+", role):
        raise ValueError("Invalid coordinator recovery role.")
    api_id = pointer.get("apiId", "")
    if coordinator and not re.fullmatch(r"[a-z0-9]{8,16}", api_id):
        raise ValueError("Invalid coordinator API identity.")
    schedule = pointer.get("slackScheduleArn", "")
    if not coordinator and not re.fullmatch(
            r"arn:aws:events:us-west-2:563535445231:rule/testrun-email-smokes-SlackSchedule-[A-Za-z0-9]+", schedule):
        raise ValueError("Invalid notification schedule.")
    try:
        current = client.get_function(FunctionName=name)
    except Exception as error:
        if getattr(error, "response", {}).get("Error", {}).get("Code") != "ResourceNotFoundException":
            raise
        current = None
    expected_code = base64.b64encode(bytes.fromhex(digest)).decode()
    expected_environment = {
        "TESTRUN_BUCKET": BUCKET, "TESTRUN_QUEUE_URL": pointer["queueUrl"],
        "TESTRUN_ENABLED": "true" if pointer.get("enabled") is True else "false",
        "TESTRUN_WORKER_MODE": pointer.get("workerMode", "relay"),
    }
    if "slackDeliveryMode" in pointer:
        expected_environment["TESTRUN_SLACK_MODE"] = pointer["slackDeliveryMode"]
    mail_rule_arn = ""
    if coordinator and "mailRecipient" in pointer:
        recipient, rule_set, bucket = (pointer.get(key, "") for key in ("mailRecipient", "mailRuleSet", "mailBucket"))
        if recipient:
            if not valid_route(recipient, rule_set) or bucket != "testrun-smoke-mail-563535445231-us-west-2":
                raise ValueError("Invalid TestRun mail recovery route.")
            mail_rule_arn = (f"arn:aws:ses:us-west-2:563535445231:receipt-rule-set/{rule_set}"
                             f":receipt-rule/{RULE_NAME}")
        elif rule_set or bucket:
            raise ValueError("Incomplete TestRun mail recovery route.")
        expected_environment.update(TESTRUN_MAIL_RECIPIENT=recipient, TESTRUN_MAIL_BUCKET=bucket)
    handler, timeout = "intake.lambda_handler", 30
    if not coordinator:
        expected_environment = {
            "TESTRUN_BUCKET": BUCKET, "TESTRUN_ENABLED": "true" if pointer.get("enabled") is True else "false",
            "TESTRUN_SLACK_MODE": pointer.get("slackDeliveryMode", "aws"),
            "TESTRUN_SLACK_APPROVED": "true" if pointer.get("slackAppApproved") is True else "false",
        }
        handler, timeout = "slack_delivery.lambda_handler", 40
    repaired = False
    if not current or current["Configuration"]["CodeSha256"] != expected_code:
        code = s3.get_object(Bucket=BUCKET, Key=key)["Body"].read()
        if hashlib.sha256(code).hexdigest() != digest:
            raise ValueError("Coordinator package checksum mismatch.")
        if current:
            client.update_function_code(FunctionName=name, ZipFile=code)
        else:
            client.create_function(FunctionName=name, Runtime="python3.13", Handler=handler,
                Role=role, Timeout=timeout, MemorySize=256, Code={"ZipFile": code},
                Environment={"Variables": expected_environment})
        repaired = True
        client.get_waiter("function_updated_v2" if current else "function_active_v2").wait(FunctionName=name,
            WaiterConfig={"Delay": 2, "MaxAttempts": 20})
    if not current:
        if coordinator:
            client.add_permission(FunctionName=name, StatementId="TestRunRecoveredApi",
                Action="lambda:InvokeFunction", Principal="apigateway.amazonaws.com",
                SourceArn=f"arn:aws:execute-api:us-west-2:563535445231:{api_id}/*/*")
            if mail_rule_arn:
                client.add_permission(FunctionName=name, StatementId="TestRunRecoveredMail",
                    Action="lambda:InvokeFunction", Principal="ses.amazonaws.com",
                    SourceAccount="563535445231", SourceArn=mail_rule_arn)
        else:
            client.add_permission(FunctionName=name, StatementId="TestRunRecoveredSlackSchedule",
                Action="lambda:InvokeFunction", Principal="events.amazonaws.com", SourceArn=schedule)
    verified = client.get_function(FunctionName=name)["Configuration"]
    if (verified["Handler"] != handler or verified["Runtime"] != "python3.13" or
        verified["Role"] != role or verified.get("Environment", {}).get("Variables") != expected_environment):
        client.update_function_configuration(FunctionName=name, Handler=handler,
            Runtime="python3.13", Role=role, Timeout=timeout, MemorySize=256,
            Environment={"Variables": expected_environment})
        client.get_waiter("function_updated_v2").wait(FunctionName=name,
            WaiterConfig={"Delay": 2, "MaxAttempts": 20})
        repaired = True
    if client.get_function(FunctionName=name)["Configuration"]["CodeSha256"] != expected_code:
        raise ValueError("Coordinator read-back checksum mismatch.")
    return {"verified": True, "repaired": repaired,
            "scope": "TestRun coordinator" if coordinator else "TestRun Slack delivery", "receiptsPreserved": True}


def lambda_handler(event, context):
    import boto3
    s3, client = boto3.client("s3"), boto3.client("lambda")
    try:
        result = check_and_repair(s3, client)
        pointer = json.loads(s3.get_object(Bucket=BUCKET, Key=PREFIX + "current.json")["Body"].read())
        if pointer.get("slackRoleArn"):
            result["slack"] = check_and_repair(s3, client, SLACK_NAME)
    except Exception:
        result = {"verified": False, "repaired": False,
                  "error": "Recovery dependency unavailable; durable receipts preserved."}
    s3.put_object(Bucket=BUCKET, Key="testrun-automation/bob/latest.json",
        Body=json.dumps(result).encode(), ContentType="application/json", ServerSideEncryption="AES256")
    return result
