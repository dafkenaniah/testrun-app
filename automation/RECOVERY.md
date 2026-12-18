# BOB recovery: TestRun smoke automation

Code, infrastructure definition and frozen backend hashes are in the versioned,
encrypted ROI backup bucket under `testrun-automation/recovery/`. The `current.json`
pointer identifies an immutable package and its SHA-256. Cloud job and daily receipts
live separately under `testrun-automation/state/`; S3 versioning must remain enabled.

The existing ROI ledger, ASG capacity, patch catalog and Title Health connector are
not changed by this automation.

The separate AWS BOB watchdog runs every five minutes. It checks the coordinator's
actual code SHA-256 against the immutable recovery pointer and restores missing or
changed Lambda code. API Gateway keeps the public router address stable across a
coordinator rebuild. The watchdog never creates plans, posts messages or resets
receipts. Its bounded repair result is retained under `testrun-automation/bob/`.
It requires its IAM role, API Gateway and the durable bucket to remain available;
loss of those infrastructure dependencies requires the documented stack recovery.

The same watchdog restores only the named `testrun-email-smokes-slack` notification
worker, its exact role, code, schedule invocation permission and saved approval
settings. Recovery never approves an app or enables automation on its own.
The app's bot credential is kept in the retained managed secret
`testrun-automation/slack`; it is never in a recovery package.
Missing EventBridge rules or IAM roles require recovery of this named stack.

The pinned Linux Slack CLI archive, its checksum, and `install_slack_cli.py` are
included in the worker recovery package. The CLI is a setup tool; the daily AWS
notification worker does not depend on a CLI login or its cache. Restore the
tool to `/opt/testrun-slack-cli` and use its own configuration directory, leaving
ROI services and ASG capacity intact.

## Dedicated Mac relay

The installed relay is in `~/Library/Application Support/TestRun Smoke Relay`.
Its worker is `com.sie.testrun.smoke-relay`; its separate BOB recovery agent is
`com.sie.testrun.smoke-relay.bob`, running every five minutes. The worker uses its
own Mac Keychain identity. No other app can occupy this queue or claim its jobs.

BOB verifies the complete frozen package, checks every code file, restores damaged
code from the immutable package, recreates an absent runtime from offline Mac wheels,
recreates its launch agent and restarts its dedicated worker. It preserves damaged
code/runtime directories as evidence. A stopped, missing or corrupt relay cannot
erase AWS receipts or cause an automatic second creation.

Recover code after a disk loss by downloading the manifest-identified package,
verifying its SHA-256 and file inventory, then running its `install_relay.py`.
Re-enrol the dedicated Keychain identity from the exact managed worker secret.
The app's TestRail credentials and corporate VPN sign-in still require the owner's
normal authentication; BOB cannot wake another computer or manufacture those logins.

If the recovery bootstrap or approved Python itself is deleted, reinstall from the
verified package. The local timer does not claim to self-repair its own missing
executable.

## AWS coordinator

CloudFormation stack `testrun-email-smokes` defines the coordinator, authenticated
Lambda URL, queue, review queue, named secret stores, log group and scoped roles.
`deploy.py`, the template, workflow definition and exact Lambda code are included in
the immutable package, so an operator/BOB repair can rebuild from the same source.

The optional [Outlook redirect](MAIL_REDIRECT.md) uses the same coordinator.
An absent coordinator is restored with the saved SES environment and scoped
invocation permission. Missing mail receipt rules or scheduler infrastructure
require stack recovery. Reuse the existing receipt set and preserve mail and
job receipts.

Do not delete the stack or replace retained resources casually. Queues and secrets
use Retain; if a stack itself is removed, existing named retained resources must be
imported into a recovered stack rather than created again with the same names.
There is no claim that a local relay timer can recreate deleted AWS infrastructure
without AWS permissions.

For the future direct EC2 worker, `bob_rebuild.py` verifies the S3 pointer and package,
installs offline Linux wheels, recreates the dedicated systemd service and preserves
creating receipts. The current relay deployment does not install that EC2 service.
A approved Sony network route is still required for direct TestRail access.

## Job states and retry rules

- `queued`: no TestRail writes; may be claimed.
- `claimed`: preview only. An expired lease may be reclaimed safely.
- `creating`: persisted before any TestRail POST. It is **never automatically
  recreated**, even when a response or computer is lost.
- `awaiting_slack`: plan and memberships verified. Only pending channels may post.
- `done`: the plan is verified in creation-only mode, or both channels were
  acknowledged when Slack is enabled. Stop checking mail for the day.
- `review_required`: partial or uncertain creation. Inspect the saved plan link and
  actual TestRail state before an explicit administrative recovery.

Each Slack channel has its own `pending → sending → sent` receipt. A lost response
at `sending` requires inspection; it is not automatically resent. The dedicated
relay stores only safe result identifiers/counts in a local outbox until AWS
acknowledges them. It can redeliver that same result after VPN loss or midnight
without creating another plan.

Never wipe, synthesize or merge receipts to make a job look uncreated. Restore a
missing receipt from a complete known S3 object version and inspect TestRail/Slack
first. The CL/profile/platform key deduplicates matching emails from either sender,
changed message IDs and later-day retries.

## Future direct AWS route

Source: AWS account 563535445231, us-west-2, VPC `vpc-0713794bc4ed84709`,
ROI subnet `subnet-00818a7cd360d8e2b`, VPC CIDR `10.201.60.0/22`.
Destination: `wwsqatestrail.wws.sony.com`, currently `172.25.36.180/32`, TCP 443.
Sony networking must supply an approved corporate routing target and return path.
Use TLS and the existing TestRail authentication; do not expose TestRail publicly.
Keep ASG min/desired/max at 1 and re-run read-only reachability and authenticated
suite preview before switching `WorkerMode` to `direct`.
