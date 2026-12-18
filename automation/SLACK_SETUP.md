# TestRun AWS notification app

The user authorized build announcements to `G010HE1R77G` and `C09BNFYTP5Y`.
The app posts only the verified TestRail smoke-plan link and title. It does not
receive email bodies, attachments, TestRail credentials, or channel history.

## Current authorization

- Slack CLI 4.14.0 is installed; the owner's CLI login to SIE is verified.
- Enterprise organization: `EFUJAD6P3`.
- Intended workspace grant: SIE, `T025FCT8A`.
- Registered app: **TestRun Smoke Announcer**, `A0CL5TCSLSG`.
- Requested bot scope: `chat:write`.
- App settings: https://api.slack.com/apps/A0CL5TCSLSG
- Sony returned `app_approval_request_denied` during installation.
- Power Automate separately returned a Sony global DLP policy block for Slack.

An administrator must approve this app and the Outlook → TestRun AWS →
Sony Slack notification workflow. Do not retry in another workspace to avoid
the policy. No test announcement has been sent by this setup.

## Finish after approved access

1. Install this exact app with the SIE workspace grant using the official Slack CLI.
   Keep the private CLI project at `~/.local/share/testrun-slack-project`.
   Keep its developer authentication at `~/.local/share/testrun-slack-cli`.
2. Have channel owners add the approved bot to both destination channels. Private
   channel membership is required; no public-channel override scope is requested.
3. Validate the bot credential with Slack's read-only `auth.test` and the approved
   installation details. Store only its bot credential and public app/workspace
   identifiers in AWS Secrets Manager `testrun-automation/slack`:
   `botToken`, `appId`, `workspaceId`. Never paste that credential into chat,
   command arguments, source files or backups.
4. Confirm the Outlook flow and channel access. Set `SlackDeliveryMode=aws`
   and `SlackAppApproved=true` in the stack and durable recovery pointer.
   The same Outlook flow can continue to submit build notifications. Future
   verified jobs will have delivery records. Creation-only jobs are already complete.

## Runtime and recovery

`slack_delivery.py` runs on AWS and uses a bot credential, not the user's CLI
session. Its app-approval guard starts false. It posts only after plan membership
verification and a durable per-channel claim. It checks Slack's `ok`, channel ID,
and message timestamp before acknowledging a post.

The worker has no automatic POST retries. An uncertain result is marked for
review; it does not send another copy. A confirmed first-channel post is not
resent if the second channel needs attention. Both acknowledgements finish the
day. No new deliveries start outside 8–10 AM Pacific.

Normal daily runs require no interactive Slack CLI sign-in. Administrative
revocation or a new consent requirement still needs the owner's normal approval.
BOB restores code and configuration without changing that authorization.
