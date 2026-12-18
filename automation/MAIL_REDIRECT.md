# Outlook redirect to AWS

This intake replaces the Power Automate HTTP handoff. It uses the same TestRail
relay and daily job receipts. The Outlook flow and Slack stay off.

The Sony mail administrator must allow automatic redirect to a dedicated
address on a domain verified in this account with MX pointing to
`inbound-smtp.us-west-2.amazonaws.com`. Do not change Sony's corporate MX or
switch an existing active SES rule set. The deployer adds one recipient rule to
the named active set in account `563535445231`.

In Outlook on the web, open **Settings → Mail → Rules → Add new rule**. Match
mail **From** `cody.sheppard@sony.com` or `alan.phelps@sony.com`, and match the
MLB 27 build-ready subject, including the Tech Test forms used by the senders.
Select **Redirect to** and enter the dedicated address. Keep the original in
Outlook. Use separate rules if Outlook does not let you select both senders.
A regular **Forward to** or a message attached to a forward does not pass.

SES must authenticate the original Sony domain (DMARC and DKIM pass), and
the original sender and date must pass validation. Attachments and links are
never used. Raw mail is kept in a private encrypted staging bucket, deleted
after processing, and expires if processing could not complete. Only parsed
build metadata is retained in the versioned receipt store. The Scheduler
checks every five minutes from 8:00 through 9:55 AM Pacific. It accepts
same-day notices received before 8 and stops selecting builds after a job is
recorded. The relay still needs Sony network access to verify the plan.

## Deploy and verify

Build a package with `automation/build_package.py`. Sign in to AWS via Sony
Okta and first deploy with creation off:

```sh
python3 automation/deploy.py --aws /path/to/aws --build /path/to/verified/build \
  --enabled false --slack-delivery off \
  --mail-recipient ADDRESS --mail-rule-set ACTIVE_SET
```

An authentic same-day redirected build can populate `state/mail/YYYY-MM-DD.json`
while disabled without creating a job or writing to TestRail. Verify
`mailIntake=ses`, `stagedMail=true`, and `enabled=false` at the authenticated
`/status` endpoint. If Outlook blocks redirect or SES cannot verify the
original sender, ask Sony IT for an approved route. Keep verification enabled.

After a read-only relay preview, re-run deploy with the same build and
`--enabled true --slack-delivery off`. The initial enable requires a verified
same-day capture for that address. Verify that the schedule is enabled, BOB
confirms the coordinator hash, and Power Automate and Slack stay off. The
first eligible production notice in the window is the live creation check.

## Recovery

The versioned recovery pointer records the exact package, recipient, staging
bucket, active receipt rule set, and schedule ARN. BOB restores the
coordinator's code, environment, and scoped SES permission if the function is
lost. To recover missing mail infrastructure, rebuild the named stack from
its saved template and parameters, preserving the active SES rule set and
versioned state bucket. Recover the Outlook rule and DNS with Sony IT.
Preserve durable daily, candidate, and job receipts.
