# TestRun morning build smokes

This automation uses `Base/build_smoke_checks.py` from the TestRun app unchanged.
The frozen recovery package records the SHA-256 of each shared backend file.

It checks Outlook every five minutes from **08:00 through 09:55 America/Los_Angeles**,
every day. In creation-only mode, it stops checking mail after verifying the day's
smoke plan and platform runs. The scheduler handles Pacific daylight saving time.

Only new-build notifications from `cody.sheppard@sony.com` and
`alan.phelps@sony.com` are accepted. The labelled build CL is required; UI Export
CLs, build-path numbers, forwarded messages, conflicting CLs and prior-day emails
are rejected. Today's messages received before 08:00 are eligible when the first
check runs. Read messages remain eligible, so reading an email cannot hide a build.

An email identifying **Tech Test builds** in its subject or body selects MLB27
**Tech Test Smoke Checks**, project 250, suite 290299. It uses the app's verified
15-check profile: DD Play vs CPU and DD Play with Friends cover CLE, LAD, MIL and
TB; the other seven checks run once per platform. Its Slack link is labelled
**MLB 27 Tech Test Smoke Checks**.

Other build notifications select MLB27 **Full Smoke Checks**, project 250, suite 262925. Platform
headings select PS5, XB2, NS2/NSW or PC runs. Automation Viewer and retired PlayGo
checks are excluded by the same app code. The default does not add uniform checks.

## Dedicated relay

Power Automate reads Outlook. AWS handles authenticated job intake, versioned job
receipts, and the daily stop condition.
The **dedicated TestRun relay** owns only TestRun smoke work. It has a separate
process, identity, queue and BOB recovery timer from Title Health Check and Confluence.
It uses TestRun's saved TestRail credentials on the VPN-connected Mac; those credentials
are never included in cloud jobs, packages, logs or Slack messages.

The ROI server's private TestRail connection was tested on November 22, 2026.
DNS resolves to 172.25.36.180; TCP 443 times out. The VPC has internet routes but no
Sony VPN, transit gateway, peering or shared transit gateway. A future approved Sony
route can enable the packaged direct AWS worker. The relay is the current fallback.

## Optional Slack announcements

Slack is deferred. With `SlackDeliveryMode=off`, a verified plan completes the
day and creates no delivery records. If the **TestRun Smoke Announcer** app is
approved later, AWS can post future verified plans once in each channel:

- `G010HE1R77G`
- `C09BNFYTP5Y`

The message is:

```text
Good Morning Everyone

<VERIFIED_PLAN_URL|MLB 27 Full Smoke Checks DD-MMM-YY CL:BUILD_CL>
```

No email notifications are sent. Slack posts occur only after the app backend verifies
the created plan and exact platform run memberships.

On November 22, Sony blocked the Power Automate Slack connection with its global
DLP policy and denied installation of TestRun Smoke Announcer, app `A0CL5TCSLSG`.
See [SLACK_SETUP.md](SLACK_SETUP.md) for app installation and channel access.

## Outlook flow

For intake without Power Automate Premium, see [Outlook redirect to AWS](MAIL_REDIRECT.md).
The redirect uses the same TestRail relay and durable job receipts.

`power-automate-flow-aws.json` defines the Outlook flow. The deployment binds the
owner's Outlook connection and configures the managed intake key in a private
temporary solution package. Public recovery ZIPs contain the key placeholder.

Each scheduled run checks `/status`. If the coordinator needs mail, the flow
uses Outlook **Get emails (V3)** to find today's build messages from the two
approved senders and submits the latest eligible message to AWS. The relay
previews, creates and checks run membership independently. A creation already
underway can finish after 10 AM.

## Build, deploy and verify

```sh
python3 automation/build_flow.py --slack-delivery aws
python3 automation/build_package.py
python3 automation/deploy.py --aws /path/to/aws --enabled false --slack-delivery off
python3 automation/publish_flow.py --aws /path/to/aws --activate
python3 automation/deploy.py --aws /path/to/aws --enabled true --slack-delivery off
```

Before enabling creation, run a read-only TestRail preview on the dedicated
relay and verify that the Outlook flow is active and bound. Activation updates
the deployed `TESTRUN_ENABLED` setting and the durable recovery pointer.

`tests/test_email_smokes.py` uses mocked APIs. `relay.py --read-only` performs only
TestRail GETs. No test creates real plans or posts messages.

The shared app's eight-minute smoke setup estimate applies once per successful plan.
Actual elapsed setup time and verified counts are retained. Smoke execution is not
credited as saved time.

See [RECOVERY.md](RECOVERY.md) for BOB rebuilds and partial-job handling.
