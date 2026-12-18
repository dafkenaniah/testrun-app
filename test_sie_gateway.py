import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent / "Base"))
import google_ai
import sie_gateway


def response(status=200, data=None):
    value = requests.Response()
    value.status_code = status
    value.url = sie_gateway.DEFAULT_GATEWAY_URL
    value._content = json.dumps(data or {}).encode("utf-8")
    return value


class SieGatewayTests(unittest.TestCase):
    def setUp(self):
        self.env = mock.patch.dict(os.environ, {
            "AI_PROVIDER": "sie-ai-gateway", "SBG_TOKEN": "test-header.test-payload.test-signature",
            "AI_GATEWAY_ATTEMPTS": "2",
        }, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)

    def test_old_saved_claude_settings_migrate_to_sonnet5_native_messages(self):
        request = sie_gateway.build_gateway_request(
            "Synthetic QA prompt", "test-token", "claude-sonnet-4-5-20250929",
            "https://gateway.ai.studios.playstation.com/anthropic-oai/v1/messages", 6000,
        )
        self.assertEqual(request["url"], sie_gateway.DEFAULT_GATEWAY_URL)
        self.assertEqual(request["json"]["model"], "claude-sonnet-5")
        self.assertEqual(request["json"]["max_tokens"], 6000)
        self.assertEqual(request["headers"]["anthropic-version"], "2023-06-01")
        self.assertEqual(request["headers"]["Authorization"], "Bearer test-token")
        self.assertNotIn("x-api-key", request["headers"])

    def test_openai_gateway_uses_responses_and_typed_message_output(self):
        request = sie_gateway.build_gateway_request(
            "Synthetic prompt", "test-token", "gpt-5.6-terra",
            "https://gateway.ai.studios.playstation.com/openai/v1/chat/completions", 700,
        )
        self.assertEqual(request["url"], sie_gateway.GATEWAY_ROOT + "/sbg/openai/v1/responses")
        self.assertEqual(request["json"], {"model": "gpt-5.6-terra", "input": "Synthetic prompt", "max_output_tokens": 700})
        self.assertNotIn("anthropic-version", request["headers"])
        self.assertEqual(sie_gateway.extract_gateway_text({"output": [
            {"type": "reasoning", "content": [{"type": "text", "text": "Do not include reasoning"}]},
            {"type": "message", "content": [{"type": "output_text", "text": "Response text"}]},
        ]}), "Response text")

    def test_gemini_gateway_uses_bearer_and_native_project_route(self):
        request = sie_gateway.build_gateway_request("Synthetic prompt", "test-token", "gemini-3.6-flash")
        self.assertEqual(request["url"], sie_gateway.GATEWAY_ROOT + "/sbg/gemini/v1/projects/sie-gcp-pss-ai-prod/locations/global/publishers/google/models/gemini-3.6-flash:generateContent")
        self.assertEqual(request["json"]["contents"][0]["parts"], [{"text": "Synthetic prompt"}])
        self.assertNotIn("x-goog-api-key", request["headers"])
        self.assertEqual(sie_gateway.extract_gateway_text({"candidates": [{"content": {"parts": [
            {"thought": True, "text": "Not output"}, {"text": "Gemini text"},
        ]}}]}), "Gemini text")

    def test_custom_endpoints_and_supported_explicit_models_are_preserved(self):
        request = sie_gateway.build_gateway_request("Synthetic", "test", "claude-sonnet-4-6", "http://127.0.0.1:8765/custom/messages")
        self.assertEqual(request["url"], "http://127.0.0.1:8765/custom/messages")
        self.assertEqual(request["json"]["model"], "claude-sonnet-4-6")

    @mock.patch.object(google_ai, "refresh_gateway_token")
    @mock.patch.object(google_ai.requests, "post")
    def test_sso_token_is_not_sent_to_a_custom_gateway_origin(self, post, refresh):
        os.environ["AI_GATEWAY_URL"] = "https://custom.invalid/v1/messages"
        with self.assertRaisesRegex(RuntimeError, "official SIE AI Gateway"):
            google_ai.generate_text_with_usage("Synthetic prompt")
        post.assert_not_called()
        refresh.assert_not_called()

    @mock.patch.object(google_ai.requests, "post")
    def test_measured_claude5_usage_preserves_existing_roi_fields_and_formula(self, post):
        post.return_value = response(data={
            "content": [{"type": "text", "text": "Synthetic QA result"}],
            "usage": {"input_tokens": 1000, "output_tokens": 500},
        })
        result = google_ai.generate_text_with_usage("Synthetic prompt")
        usage = result["usage"]
        self.assertEqual(usage["provider"], "sie-ai-gateway")
        self.assertEqual(usage["model"], "claude-sonnet-5")
        self.assertEqual((usage["inputTokens"], usage["outputTokens"], usage["totalTokens"]), (1000, 500, 1500))
        self.assertEqual((usage["input_tokens"], usage["output_tokens"], usage["total_tokens"]), (1000, 500, 1500))
        self.assertEqual(usage["estimatedCostUsd"], 0.007)
        self.assertEqual(usage["estimated_cost_usd"], 0.007)
        self.assertEqual(usage["pricingSource"], "sie-gateway-catalog-claude-sonnet-5")
        self.assertFalse(usage["estimatedTokens"])
        self.assertEqual(usage["calculationSource"], "provider-token-usage")
        self.assertFalse(post.call_args.kwargs["allow_redirects"])

    def test_claude5_cache_usage_uses_catalog_rates_and_complete_token_totals(self):
        usage = google_ai.normalize_usage("sie-ai-gateway", "claude-sonnet-5", "Prompt", "Text", {
            "input_tokens": 1000, "output_tokens": 500,
            "cache_read_input_tokens": 2000, "cache_creation_input_tokens": 400,
        })
        self.assertEqual(usage["inputTokens"], 3400)
        self.assertEqual(usage["totalTokens"], 3900)
        self.assertEqual(usage["estimatedCostUsd"], 0.0084)
        self.assertEqual(usage["cacheReadInputTokens"], 2000)
        self.assertEqual(usage["cacheWriteInputTokens"], 400)
        self.assertEqual(usage["pricingRatesUsdPerMillion"], {"input": 2.0, "output": 10.0, "cacheRead": 0.2, "cacheWrite": 2.5})
        self.assertFalse(usage["estimatedTokens"])

    def test_custom_cost_overrides_and_legacy_model_rates_remain_effective(self):
        self.assertEqual(google_ai.get_cost_rates("pss-ai-gateway", "claude-sonnet-4-6"), (3.0, 15.0))
        os.environ["AI_INPUT_COST_PER_MILLION"] = "4"
        os.environ["AI_OUTPUT_COST_PER_MILLION"] = "20"
        usage = google_ai.normalize_usage("sie-ai-gateway", "claude-sonnet-5", "Prompt", "Text", {
            "input_tokens": 1000, "output_tokens": 500, "cache_read_input_tokens": 2000,
        })
        self.assertEqual(usage["estimatedCostUsd"], 0.022)
        self.assertEqual(usage["pricingSource"], "environment-ai-cost-overrides")

    @mock.patch.object(google_ai.requests, "post")
    def test_missing_okta_token_requires_sign_in_without_application_key(self, post):
        os.environ.pop("SBG_TOKEN")
        os.environ["SIE_GATEWAY_AUTH_MODE"] = "okta"
        with self.assertRaisesRegex(RuntimeError, "Sign in.*Okta"):
            google_ai.generate_text_with_usage("Synthetic prompt")
        post.assert_not_called()

    @mock.patch.object(google_ai.subprocess, "run")
    @mock.patch.object(google_ai.requests, "post")
    def test_expired_token_refreshes_once_with_packaged_helper(self, post, run):
        os.environ["GIMME_AI_CREDS_PATH"] = "C:/synthetic/gimme-ai-creds.exe"
        run.return_value = subprocess.CompletedProcess([], 0, "renewed-header.renewed-payload.renewed-signature\n", "")
        observed = []
        responses = [response(401), response(data={"content": [{"type": "text", "text": "Renewed result"}]})]
        def call(*args, **kwargs):
            observed.append(dict(kwargs["headers"]))
            return responses.pop(0)
        post.side_effect = call
        self.assertEqual(google_ai.generate_text_with_usage("Synthetic prompt")["text"], "Renewed result")
        self.assertEqual(observed[0]["Authorization"], "Bearer test-header.test-payload.test-signature")
        self.assertEqual(observed[1]["Authorization"], "Bearer renewed-header.renewed-payload.renewed-signature")
        self.assertEqual(run.call_count, 1)
        self.assertEqual(run.call_args.args[0][1:], ["--helper=claude", "--org", "sbg", "--quiet", "--no-clipboard", "--timeout", "120"])
        self.assertEqual(os.environ["SBG_TOKEN"], "renewed-header.renewed-payload.renewed-signature")

    @mock.patch.object(google_ai, "refresh_gateway_token", return_value="renewed.test.token")
    @mock.patch.object(google_ai, "generate_text_with_chatgpt_fallback_usage")
    @mock.patch.object(google_ai.requests, "post")
    def test_rejected_refreshed_token_stops_without_external_fallback(self, post, fallback, refresh):
        post.side_effect = [response(401), response(401)]
        with self.assertRaisesRegex(RuntimeError, "token was rejected"):
            google_ai.generate_text_with_usage("Synthetic prompt")
        self.assertEqual(post.call_count, 2)
        refresh.assert_called_once()
        fallback.assert_not_called()

    @mock.patch.object(google_ai.subprocess, "run")
    def test_refresh_accepts_bare_jwt_and_opaque_tokens_but_rejects_multiline(self, run):
        os.environ["GIMME_AI_CREDS_PATH"] = "C:/synthetic/gimme-ai-creds.exe"
        for token in ("synthetic-header.synthetic-payload.synthetic-signature", "synthetic-opaque-token-value_1234+/=="):
            with self.subTest(kind="bare-token"):
                run.return_value = subprocess.CompletedProcess([], 0, token + "\n", "")
                self.assertEqual(google_ai.refresh_gateway_token(), token)
        output = "synthetic-header.synthetic-payload.synthetic-signature\nUnexpected log line"
        run.return_value = subprocess.CompletedProcess([], 0, output, "")
        with self.assertRaisesRegex(RuntimeError, "could not be renewed") as result:
            google_ai.refresh_gateway_token()
        self.assertNotIn("synthetic-header", str(result.exception))

    @mock.patch.object(google_ai, "generate_text_with_chatgpt_fallback_usage")
    @mock.patch.object(google_ai.requests, "post")
    def test_missing_gateway_model_is_clear_and_not_sent_to_another_provider(self, post, fallback):
        post.return_value = response(404, {"error": "synthetic-private-body"})
        with self.assertRaisesRegex(RuntimeError, "model was not found") as result:
            google_ai.generate_text_with_usage("Synthetic prompt")
        self.assertNotIn("synthetic-private-body", str(result.exception))
        self.assertEqual(post.call_count, 1)
        fallback.assert_not_called()

    def test_empty_or_failed_gateway_outputs_do_not_silently_succeed(self):
        for data in ({"output": []}, {"status": "failed"}, {"error": {"message": "private"}}):
            with self.subTest(data=data), self.assertRaises(RuntimeError):
                sie_gateway.extract_gateway_text(data)


if __name__ == "__main__":
    unittest.main()
