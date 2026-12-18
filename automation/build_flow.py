"""Build a secret-free Power Automate definition for the designer/solution owner."""
import argparse
import json
from pathlib import Path


def http(method, path, body=None, after=None):
    inputs = {"method": method, "uri": "@concat(parameters('ApiUrl'), '" + path + "')",
              "headers": {"x-testrun-key": "@parameters('IngestKey')"},
              "retryPolicy": {"type": "none"}}
    if body is not None:
        inputs["body"] = body
    return {"type": "Http", "inputs": inputs, "runAfter": after or {},
            "runtimeConfiguration": {"secureData": {"properties": ["inputs", "outputs"]}}}


def build(slack_delivery="flow", output=None):
    if slack_delivery not in {"flow", "aws"}:
        raise ValueError("Choose Power Automate or approved AWS bot delivery.")
    actions = {
        "Status": http("GET", "/status"),
        "Initialize_status": {"type": "InitializeVariable", "runAfter": {"Status": ["Succeeded"]},
            "inputs": {"variables": [{"name": "Status", "type": "object", "value": "@body('Status')"}]}},
        "If_active": {"type": "If", "runAfter": {"Initialize_status": ["Succeeded"]},
            "expression": "@and(variables('Status')?['enabled'], variables('Status')?['inWindow'], not(variables('Status')?['done']), not(coalesce(variables('Status')?['requiresReview'], false)))",
            "actions": {}, "else": {"actions": {}}},
    }
    active = actions["If_active"]["actions"]
    active["If_check_mail"] = {"type": "If", "expression": "@variables('Status')?['canCheckMail']", "runAfter": {},
        "actions": {
            "Get_emails": {"type": "OpenApiConnection", "runAfter": {}, "inputs": {
                "host": {"apiId": "/providers/Microsoft.PowerApps/apis/shared_office365",
                         "connectionName": "shared_office365", "operationId": "GetEmailsV3"},
                "authentication": "@parameters('$authentication')",
                "parameters": {"folderPath": "Inbox", "fetchOnlyUnread": False, "includeAttachments": False, "top": 100,
                    "searchQuery": "@concat('(from:cody.sheppard@sony.com OR from:alan.phelps@sony.com) AND received>=', formatDateTime(convertTimeZone(utcNow(), 'UTC', 'Pacific Standard Time'), 'yyyy-MM-dd'))"}},
                "runtimeConfiguration": {"secureData": {"properties": ["inputs", "outputs"]}}},
            "Filter_today": {"type": "Query", "runAfter": {"Get_emails": ["Succeeded"]},
                "inputs": {"from": "@body('Get_emails')?['value']",
                    "where": "@and(greaterOrEquals(ticks(item()?['receivedDateTime']), ticks(convertTimeZone(startOfDay(convertTimeZone(utcNow(), 'UTC', 'Pacific Standard Time')), 'Pacific Standard Time', 'UTC'))), or(startsWith(replace(toLower(coalesce(item()?['subject'], '')), 'mlb 27', 'mlb27'), 'new mlb27 '), startsWith(replace(toLower(coalesce(item()?['subject'], '')), 'mlb 27', 'mlb27'), 'mlb27 ')), contains(toLower(coalesce(item()?['subject'], '')), 'build'), or(contains(toLower(coalesce(item()?['subject'], '')), 'ready for test'), contains(toLower(coalesce(item()?['subject'], '')), 'ready for tech test'), contains(toLower(coalesce(item()?['subject'], '')), 'ready for tech-test')))"}},
            "If_mail_found": {"type": "If", "runAfter": {"Filter_today": ["Succeeded"]},
                "expression": "@greater(length(body('Filter_today')), 0)",
                "actions": {
                    "Latest_mail": {"type": "Compose", "runAfter": {}, "inputs": "@last(sort(body('Filter_today'), 'receivedDateTime'))"},
                    "Queue_build": http("POST", "/notify", {
                        "sender": "@outputs('Latest_mail')?['from']", "subject": "@outputs('Latest_mail')?['subject']",
                        "body": "@outputs('Latest_mail')?['body']", "messageId": "@outputs('Latest_mail')?['id']",
                        "receivedAt": "@outputs('Latest_mail')?['receivedDateTime']"}, {"Latest_mail": ["Succeeded"]})
                }, "else": {"actions": {}}}
        }, "else": {"actions": {}}}
    active["Wait_for_worker"] = {"type": "Until", "runAfter": {"If_check_mail": ["Succeeded"]},
        "expression": "@or(equals(variables('Status')?['status'], 'awaiting_slack'), variables('Status')?['done'], variables('Status')?['requiresReview'], equals(variables('Status')?['status'], 'waiting'), and(not(variables('Status')?['inWindow']), not(equals(variables('Status')?['status'], 'creating'))))",
        "limit": {"count": 45, "timeout": "PT15M"},
        "actions": {
            "Refresh_status": http("GET", "/status"),
            "Save_status": {"type": "SetVariable", "runAfter": {"Refresh_status": ["Succeeded"]},
                            "inputs": {"name": "Status", "value": "@body('Refresh_status')"}},
            "Wait": {"type": "Wait", "runAfter": {"Save_status": ["Succeeded"]},
                     "inputs": {"interval": {"count": 20, "unit": "Second"}}}
        }}
    active["If_verified"] = {"type": "If", "runAfter": {"Wait_for_worker": ["Succeeded"]},
        "expression": "@and(equals(variables('Status')?['status'], 'awaiting_slack'), not(variables('Status')?['requiresReview']))",
        "actions": {}, "else": {"actions": {}}}
    posts = {
        "Claim_delivery": http("POST", "/slack/claim", {
            "jobKey": "@variables('Status')?['jobKey']", "channel": "@items('Each_channel')"}),
        "If_claimed": {"type": "If", "runAfter": {"Claim_delivery": ["Succeeded"]},
            "expression": "@body('Claim_delivery')?['post']", "actions": {
                "Post_message": {"type": "OpenApiConnection", "runAfter": {}, "inputs": {
                    "host": {"apiId": "/providers/Microsoft.PowerApps/apis/shared_slack",
                             "connectionName": "shared_slack", "operationId": "PostMessage_V2"},
                    "authentication": "@parameters('$authentication')",
                    "parameters": {"channel": "@items('Each_channel')", "text": "@body('Claim_delivery')?['message']",
                                   "as_user": True, "mrkdwn": True, "unfurl_links": False, "unfurl_media": False},
                    "retryPolicy": {"type": "none"}}},
                "Acknowledge_delivery": http("POST", "/slack/ack", {
                    "jobKey": "@variables('Status')?['jobKey']", "channel": "@items('Each_channel')",
                    "deliveryId": "@body('Claim_delivery')?['deliveryId']"}, {"Post_message": ["Succeeded"]}),
                "Flag_failed_delivery": http("POST", "/slack/fail", {
                    "jobKey": "@variables('Status')?['jobKey']", "channel": "@items('Each_channel')",
                    "deliveryId": "@body('Claim_delivery')?['deliveryId']"}, {"Post_message": ["Failed", "TimedOut"]})
            }, "else": {"actions": {}}}
    }
    active["If_verified"]["actions"]["Each_channel"] = {
        "type": "Foreach", "foreach": "@variables('Status')?['pendingChannels']", "runAfter": {},
        "runtimeConfiguration": {"concurrency": {"repetitions": 1}}, "actions": posts}
    if slack_delivery == "aws":
        # The relay and optional AWS notifier own the rest of the job. Keep
        # every mailbox check independent of the worker's execution time.
        del active["Wait_for_worker"]
        del active["If_verified"]
    definition = {
        "$schema": "https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#",
        "contentVersion": "1.0.0.0",
        "parameters": {"ApiUrl": {"type": "String", "defaultValue": "SET_DEPLOYED_API_URL_WITHOUT_TRAILING_SLASH"},
                       "IngestKey": {"type": "SecureString"}, "$connections": {"type": "Object", "defaultValue": {}},
                       "$authentication": {"type": "SecureObject", "defaultValue": {}}},
        "triggers": {"Every_five_minutes_8_to_10_Pacific": {"type": "Recurrence",
            "recurrence": {"frequency": "Day", "interval": 1, "timeZone": "Pacific Standard Time",
                           "schedule": {"hours": [8, 9], "minutes": list(range(0, 60, 5))}},
            "runtimeConfiguration": {"concurrency": {"runs": 1, "maximumWaitingRuns": 10}}}},
        "actions": actions,
    }
    path = output or Path(__file__).with_name(
        "power-automate-flow-aws.json" if slack_delivery == "aws" else "power-automate-flow.json")
    references = {"shared_office365": {"api": {"name": "shared_office365"}}}
    if slack_delivery == "flow":
        references["shared_slack"] = {"api": {"name": "shared_slack"}}
    note = (
        "Reference definition for Outlook intake and AWS delivery. Bind the Outlook connection "
        "in the solution. The relay creates and verifies the plan independently. "
        "Any future approved Slack delivery runs on AWS. This JSON alone is not an importable solution ZIP."
        if slack_delivery == "aws" else
        "Reference definition. Bind your Outlook and Slack connections in the designer or a "
        "managed solution; this JSON alone is not an importable solution ZIP."
    )
    path.write_text(json.dumps({"name": "TestRun Morning Build Smokes", "definition": definition,
        "connectionReferences": references,
        "note": note}, indent=2) + "\n")
    print("Power Automate reference definition written.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--slack-delivery", choices=["flow", "aws"], default="flow")
    build(parser.parse_args().slack_delivery)
