#!/usr/bin/env python3
"""
Minimal Google Gemini REST helper used by backend scripts.
"""

from __future__ import annotations

import os
import re
import subprocess
import time
from math import ceil
from typing import Any
from urllib.parse import urlsplit

import requests

from secret_config import _ensure_env_loaded
from sie_gateway import request_gateway, resolve_gateway_service_key

_ensure_env_loaded()

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
CHATGPT_FALLBACK_MODEL = os.getenv("CHATGPT_FALLBACK_MODEL") or os.getenv("OPENAI_FALLBACK_MODEL") or "chatgpt-5.5"
CHATGPT_FALLBACK_URL = (
    os.getenv("CHATGPT_FALLBACK_URL")
    or os.getenv("OPENAI_CHAT_COMPLETIONS_URL")
    or "https://api.openai.com/v1/chat/completions"
)


def estimate_token_count(text: str) -> int:
    return max(1, ceil(len(text or "") / 4))


def get_cost_rates(provider: str, model: str) -> tuple[float, float]:
    input_override = os.getenv("AI_INPUT_COST_PER_MILLION")
    output_override = os.getenv("AI_OUTPUT_COST_PER_MILLION")
    if input_override and output_override:
        return float(input_override), float(output_override)

    if model.strip().casefold() == "claude-sonnet-5":
        # SIE model catalog: USD per 1M tokens (confirmed 2026-10-27).
        return 2.00, 10.00

    provider_value = f"{provider} {model}".casefold()
    if "gemini" in provider_value:
        if "flash-lite" in provider_value:
            return 0.10, 0.40
        return 0.30, 2.50
    if "claude" in provider_value or "anthropic" in provider_value or "gateway" in provider_value:
        return 3.00, 15.00
    return 1.00, 5.00


def normalize_usage(
    provider: str,
    model: str,
    prompt: str,
    text: str,
    raw_usage: dict[str, Any] | None = None,
) -> dict[str, Any]:
    raw_usage = raw_usage or {}
    is_sonnet5 = model.strip().casefold() == "claude-sonnet-5"
    input_tokens = (
        raw_usage.get("input_tokens")
        or raw_usage.get("prompt_tokens")
        or raw_usage.get("promptTokenCount")
        or raw_usage.get("inputTokens")
        or 0
    )
    output_tokens = (
        raw_usage.get("output_tokens")
        or raw_usage.get("completion_tokens")
        or raw_usage.get("candidatesTokenCount")
        or raw_usage.get("outputTokens")
        or 0
    )
    total_tokens = raw_usage.get("total_tokens") or raw_usage.get("totalTokenCount") or raw_usage.get("totalTokens") or 0

    # Anthropic reports uncached input separately from cache creation/read input.
    cache_read_tokens = int(raw_usage.get("cache_read_input_tokens") or 0) if is_sonnet5 else 0
    cache_write_tokens = int(raw_usage.get("cache_creation_input_tokens") or 0) if is_sonnet5 else 0
    uncached_input_tokens = int(input_tokens)
    input_tokens = uncached_input_tokens + cache_read_tokens + cache_write_tokens

    estimated_tokens = False
    if not input_tokens:
        input_tokens = estimate_token_count(prompt)
        uncached_input_tokens = input_tokens
        estimated_tokens = True
    if not output_tokens:
        output_tokens = estimate_token_count(text)
        estimated_tokens = True
    if not total_tokens:
        total_tokens = int(input_tokens) + int(output_tokens)

    input_rate, output_rate = get_cost_rates(provider, model)
    custom_rates = bool(os.getenv("AI_INPUT_COST_PER_MILLION") and os.getenv("AI_OUTPUT_COST_PER_MILLION"))
    cache_read_rate = input_rate if custom_rates else 0.20
    cache_write_rate = input_rate if custom_rates else 2.50
    estimated_cost = (
        ((uncached_input_tokens / 1_000_000) * input_rate)
        + ((int(output_tokens) / 1_000_000) * output_rate)
        + ((cache_read_tokens / 1_000_000) * cache_read_rate)
        + ((cache_write_tokens / 1_000_000) * cache_write_rate)
    )
    catalog_metadata = {} if not is_sonnet5 else {
        "uncachedInputTokens": uncached_input_tokens,
        "cacheReadInputTokens": cache_read_tokens,
        "cacheWriteInputTokens": cache_write_tokens,
        "pricingRatesUsdPerMillion": {
            "input": input_rate, "output": output_rate,
            "cacheRead": cache_read_rate, "cacheWrite": cache_write_rate,
        },
    }

    return {
        "usedAi": True,
        "provider": provider,
        "model": model,
        "input_tokens": int(input_tokens),
        "output_tokens": int(output_tokens),
        "total_tokens": int(total_tokens),
        "inputTokens": int(input_tokens),
        "outputTokens": int(output_tokens),
        "totalTokens": int(total_tokens),
        "estimated_cost_usd": round(estimated_cost, 6),
        "estimatedCostUsd": round(estimated_cost, 6),
        "estimated": estimated_tokens,
        "estimated_tokens": estimated_tokens,
        "estimatedTokens": estimated_tokens,
        "pricingSource": "environment-ai-cost-overrides" if custom_rates else "sie-gateway-catalog-claude-sonnet-5" if is_sonnet5 else "default-gemini-flash-lite-estimate" if "gemini" in f"{provider} {model}".casefold() and "flash-lite" in f"{provider} {model}".casefold() else (
            "default-gemini-flash-estimate" if "gemini" in f"{provider} {model}".casefold() else (
                "default-claude-sonnet-estimate" if "claude" in f"{provider} {model}".casefold() or "anthropic" in f"{provider} {model}".casefold() or "gateway" in f"{provider} {model}".casefold() else "default-ai-estimate"
            )
        ),
        "calculationSource": "app-token-estimate" if estimated_tokens else "provider-token-usage",
        "tokenBasis": (
            "Token counts estimated from prompt and response length because the provider response did not include complete usage."
            if estimated_tokens
            else "Token counts returned by the AI provider response."
        ),
        "cost_basis": "Estimated from token counts and provider default rates. Override with AI_INPUT_COST_PER_MILLION and AI_OUTPUT_COST_PER_MILLION when needed.",
        **catalog_metadata,
    }


def get_ai_api_key() -> str:
    preferred_env = (os.getenv("AI_API_KEY_ENV_VAR") or "GEMINI_API_KEY").strip() or "GEMINI_API_KEY"
    for env_name in (
        preferred_env,
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "AI_API_KEY",
        "PSSAI_API_KEY",
    ):
        value = os.getenv(env_name)
        if value:
            return value

    raise RuntimeError(
        f"Missing AI API key. Set {preferred_env} (or GEMINI_API_KEY / GOOGLE_API_KEY)."
    )


def get_ai_model() -> str:
    return (
        os.getenv("GOOGLE_GEMINI_MODEL")
        or os.getenv("AI_MODEL")
        or "gemini-2.5-flash"
    )


def get_chatgpt_fallback_key() -> str:
    for env_name in ("CHATGPT_FALLBACK_API_KEY", "CHATGPT_API_KEY", "OPENAI_API_KEY"):
        value = os.getenv(env_name)
        if value:
            return value
    return ""


def extract_chat_completion_text(result: dict[str, Any]) -> str:
    choices = result.get("choices") or []
    if choices:
        message = choices[0].get("message") or {}
        content = message.get("content")
        if isinstance(content, str) and content.strip():
            return content.strip()
        if isinstance(content, list):
            text = "\n".join(
                str(part.get("text") or "").strip()
                for part in content
                if isinstance(part, dict) and (part.get("text") or "").strip()
            ).strip()
            if text:
                return text
    output = result.get("output") or []
    text_parts: list[str] = []
    for item in output:
        for part in item.get("content", []) if isinstance(item, dict) else []:
            if isinstance(part, dict) and part.get("text"):
                text_parts.append(str(part["text"]).strip())
    text = "\n".join(part for part in text_parts if part).strip()
    if text:
        return text
    raise RuntimeError("ChatGPT fallback response did not include text output.")


def generate_text_with_chatgpt_fallback_usage(
    prompt: str,
    max_output_tokens: int = 512,
    gateway_error: str = "",
) -> dict[str, Any]:
    api_key = get_chatgpt_fallback_key()
    if not api_key:
        raise RuntimeError(f"{gateway_error}; ChatGPT fallback key is not configured.")

    response = requests.post(
        CHATGPT_FALLBACK_URL,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={
            "model": CHATGPT_FALLBACK_MODEL,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.2,
            "max_tokens": max_output_tokens,
        },
        timeout=int(os.getenv("CHATGPT_FALLBACK_TIMEOUT_SECONDS") or "180"),
    )
    response.raise_for_status()
    result = response.json()
    text = extract_chat_completion_text(result)
    raw_usage = result.get("usage") or result.get("usageMetadata") or {}
    return {
        "text": text,
        "usage": normalize_usage("chatgpt-fallback", CHATGPT_FALLBACK_MODEL, prompt, text, raw_usage),
        "raw_usage": raw_usage,
        "fallbackFrom": "pss-ai-gateway",
        "fallbackReason": gateway_error,
    }


def refresh_gateway_token() -> str:
    """Renew an expired per-user Okta token using the packaged Sony helper."""
    helper = os.getenv("GIMME_AI_CREDS_PATH")
    if not helper:
        raise RuntimeError("SIE AI Gateway sign-in expired. Sign in again from the app.")
    try:
        result = subprocess.run(
            [helper, "--helper=claude", "--org", "sbg", "--quiet", "--no-clipboard", "--timeout", "120"],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, encoding="utf-8", timeout=135, check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError("SIE AI Gateway token could not be renewed. Sign in again from the app.") from None
    renewed = (result.stdout or "").strip()
    if result.returncode or len(renewed) < 16 or not re.fullmatch(r"[A-Za-z0-9._~+/-]+=*", renewed):
        raise RuntimeError("SIE AI Gateway token could not be renewed. Sign in again from the app.")
    os.environ["SBG_TOKEN"] = renewed
    return renewed


def generate_text_with_ps_gateway_usage(prompt: str, max_output_tokens: int = 512) -> dict[str, Any]:
    application_key = resolve_gateway_service_key(os.environ)
    if (not application_key and os.getenv("SIE_DESKTOP_AI_APP_ID")
            and os.getenv("SIE_GATEWAY_AUTH_MODE") != "okta"):
        raise RuntimeError("The configured AI application key is missing and the shared connector connection is unavailable. Check the team AI settings and retry.")
    result = request_gateway(
        prompt, application_key=application_key,
        token=os.getenv("SBG_TOKEN") or os.getenv("SIE_GATEWAY_TOKEN") or "",
        model=os.getenv("AI_GATEWAY_MODEL") or os.getenv("AI_MODEL"),
        endpoint=os.getenv("AI_GATEWAY_URL"),
        max_output_tokens=max_output_tokens,
        project_id=os.getenv("AI_GATEWAY_PROJECT_ID"),
        timeout_seconds=int(os.getenv("AI_GATEWAY_TIMEOUT_SECONDS") or "180"),
        attempts=int(os.getenv("AI_GATEWAY_ATTEMPTS") or "3"),
        post=requests.post, refresh_token=refresh_gateway_token,
        app_id=os.getenv("SIE_DESKTOP_AI_APP_ID") or "",
    )
    model, text, raw_usage = result["model"], result["text"], result["usage"]
    return {
        "text": text,
        "usage": normalize_usage("sie-ai-gateway", model, prompt, text, raw_usage),
        "raw_usage": raw_usage,
    }


def generate_text_with_ps_gateway(prompt: str, max_output_tokens: int = 512) -> str:
    return generate_text_with_ps_gateway_usage(prompt, max_output_tokens=max_output_tokens)["text"]


def extract_text(response_json: dict) -> str:
    candidates = response_json.get("candidates") or []
    text_parts: list[str] = []

    for candidate in candidates:
        content = candidate.get("content") or {}
        parts = content.get("parts") or []
        for part in parts:
            text = part.get("text")
            if text:
                text_parts.append(text)

    text = "\n".join(part.strip() for part in text_parts if part and part.strip()).strip()
    if text:
        return text

    prompt_feedback = response_json.get("promptFeedback") or {}
    block_reason = prompt_feedback.get("blockReason")
    if block_reason:
        raise RuntimeError(f"Gemini response blocked: {block_reason}")

    raise RuntimeError("Gemini response did not include text output.")


def generate_text(prompt: str, max_output_tokens: int = 512, temperature: float = 0.4) -> str:
    return generate_text_with_usage(prompt, max_output_tokens=max_output_tokens, temperature=temperature)["text"]


def generate_text_with_usage(prompt: str, max_output_tokens: int = 512, temperature: float = 0.4) -> dict[str, Any]:
    provider = (os.getenv("AI_PROVIDER") or "google-gemini").strip().lower()
    if provider in {"sie-ai-gateway", "sbg-ai-gateway", "sbg", "pss-ai-gateway", "ai-gateway", "anthropic-oai", "playstation-ai"}:
        return generate_text_with_ps_gateway_usage(prompt, max_output_tokens=max_output_tokens)

    api_key = get_ai_api_key()
    model = get_ai_model()
    url = f"{GEMINI_BASE_URL}/models/{model}:generateContent"
    response = requests.post(
        url,
        headers={
            "x-goog-api-key": api_key,
            "Content-Type": "application/json",
        },
        json={
            "contents": [
                {
                    "parts": [
                        {"text": prompt}
                    ]
                }
            ],
            "generationConfig": {
                "maxOutputTokens": max_output_tokens,
                "temperature": temperature,
            },
        },
        timeout=60,
    )
    response.raise_for_status()
    response_json = response.json()
    text = extract_text(response_json)
    raw_usage = response_json.get("usageMetadata") or response_json.get("usage") or {}
    return {
        "text": text,
        "usage": normalize_usage(provider, model, prompt, text, raw_usage),
        "raw_usage": raw_usage,
    }
