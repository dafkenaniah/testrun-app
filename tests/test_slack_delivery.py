"""Approved AWS bot delivery uses the same receipts as the Power Automate path."""
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "automation"))
from slack_delivery import APP_ID, CHANNELS, SlackBot, deliver, lambda_handler
import test_email_smokes as fixtures
from test_email_smokes import NOW


class Bot:
    def __init__(self, fail_at=None):
        self.posts = []
        self.fail_at = fail_at

    def post(self, channel, message):
        self.posts.append((channel, message))
        if len(self.posts) == self.fail_at:
            raise TimeoutError("Unknown provider outcome")


class SlackDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.EmailSmokeTests()
        self.fixture.setUp()
        self.job = self.fixture.queued()
        self.fixture.run_shared_backend(self.job)

    def test_two_channels_once_and_daily_stop(self):
        bot = Bot()
        result = deliver(self.fixture.settings, self.fixture.store, bot, NOW)
        self.assertEqual(result, {"status": "done", "posted": 2})
        self.assertEqual({channel for channel, _ in bot.posts}, CHANNELS)
        self.assertTrue(all("Full Smoke Checks 20-NOV-26 CL:1371706" in text
                            for _, text in bot.posts))
        self.assertEqual(deliver(self.fixture.settings, self.fixture.store, bot, NOW)["posted"], 0)
        self.assertEqual(len(bot.posts), 2)

    def test_uncertain_post_is_flagged_without_duplicate_or_second_channel(self):
        bot = Bot(fail_at=1)
        self.assertEqual(deliver(self.fixture.settings, self.fixture.store, bot, NOW)["status"],
                         "review_required")
        self.assertEqual(deliver(self.fixture.settings, self.fixture.store, bot, NOW)["posted"], 0)
        self.assertEqual(len(bot.posts), 1)

    def test_disabled_and_ten_am_do_not_post(self):
        bot = Bot()
        self.fixture.settings["enabled"] = False
        self.assertEqual(deliver(self.fixture.settings, self.fixture.store, bot, NOW)["posted"], 0)
        self.fixture.settings["enabled"] = True
        self.assertEqual(deliver(self.fixture.settings, self.fixture.store, bot,
                                 NOW.replace(hour=18))["posted"], 0)
        self.assertEqual(bot.posts, [])

    def test_pending_only_does_not_resend_acknowledged_channel(self):
        receipt, etag = self.fixture.store.read("jobs/" + self.job["jobKey"])
        first = self.fixture.settings["slackChannels"][0]
        receipt["channels"][first]["status"] = "sent"
        self.fixture.store.write("jobs/" + self.job["jobKey"], receipt, etag)
        bot = Bot()
        self.assertEqual(deliver(self.fixture.settings, self.fixture.store, bot, NOW)["posted"], 1)
        self.assertNotEqual(bot.posts[0][0], first)

    def test_bot_requires_workspace_app_and_bot_token(self):
        valid = {"botToken": "xoxb-fixture", "workspaceId": "T025FCT8A", "appId": APP_ID}
        for change in [{"botToken": "xoxp-user"}, {"workspaceId": "TOTHER"}, {"appId": ""},
                       {"appId": "AOTHER"}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                SlackBot(dict(valid, **change))
        SlackBot(valid)

    def test_unapproved_channel_does_not_contact_slack(self):
        client = SlackBot({"botToken": "xoxb-fixture", "workspaceId": "T025FCT8A",
                           "appId": APP_ID})
        with patch.object(client.opener, "open") as request:
            with self.assertRaises(ValueError):
                client.post("COTHER", "message")
            request.assert_not_called()

    def test_slack_ok_channel_and_timestamp_must_all_be_confirmed(self):
        client = SlackBot({"botToken": "xoxb-fixture", "workspaceId": "T025FCT8A",
                           "appId": APP_ID})
        channel = "G010HE1R77G"
        for body in [{"ok": False, "error": "not_in_channel"},
                     {"ok": True, "channel": "COTHER", "ts": "1.2"},
                     {"ok": True, "channel": channel, "ts": ""}]:
            with self.subTest(body=body), patch.object(client.opener, "open",
                    return_value=io.BytesIO(json.dumps(body).encode())):
                with self.assertRaises(RuntimeError):
                    client.post(channel, "verified plan link")
        with patch.object(client.opener, "open", return_value=io.BytesIO(
                json.dumps({"ok": True, "channel": channel, "ts": "1.2"}).encode())):
            client.post(channel, "verified plan link")

    def test_post_credentials_are_not_forwarded_to_redirects(self):
        from slack_delivery import NoRedirect
        self.assertIsNone(NoRedirect().redirect_request(None, None, 302, "", {}, "https://other.invalid"))

    def test_disabled_lambda_does_not_read_credentials(self):
        with patch.dict("os.environ", {"TESTRUN_ENABLED": "false", "TESTRUN_SLACK_MODE": "aws"}):
            self.assertEqual(lambda_handler({}, None), {"status": "disabled", "posted": 0})

    def test_unapproved_app_cannot_run_even_when_other_automation_is_enabled(self):
        with patch.dict("os.environ", {"TESTRUN_ENABLED": "true", "TESTRUN_SLACK_MODE": "aws",
                                       "TESTRUN_SLACK_APPROVED": "false"}):
            self.assertEqual(lambda_handler({}, None), {"status": "disabled", "posted": 0})


if __name__ == "__main__":
    unittest.main()
