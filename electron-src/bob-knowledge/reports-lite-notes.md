# Reports App Lite Notes

Reports Lite and the full Reports App share the reporting workflows and hosted patch service, but they can use different runtime identities.

- Reports Lite patch identity: `mlb-reports-lite`
- Full Reports patch identity: `report-app`
- A patch intended for both must declare/register both identities or approved aliases.
- Normal users do not need a patch-admin token.
- After a patch installs, restart the app so the updated runtime loads.
- If one identity sees a patch and the other does not, compare the app ID and aliases returned by the patch-plan endpoint.
- Never copy user credentials or tokens from one installation to another.

## Confluence Page Builder

Both Reports and Reports Lite include the shared Confluence Page Builder tab. It turns an objective and pasted notes into editable Markdown, previews the result, lets the user choose a space home and parent page, and creates an unpublished Confluence draft using the Markdown macro. The user must review and publish the page in Confluence. A successful draft records the `confluence-page-draft` time-savings action; failed attempts do not.

## BOB workflow verification

BOB may run only explicitly wired deterministic workflow tests. Test mode uses the current form inputs and the same workflow implementation as the user-facing action. It must return passed, failed, inconclusive, or unsupported; it must not infer success. Test runs set minutes saved to null and submit no local or remote ROI/time-savings event. Head-to-Head report generation is the first supported Reports workflow.
