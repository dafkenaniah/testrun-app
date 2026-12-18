"""Native SIE AI Gateway request/response formats, with legacy config migration."""
from __future__ import annotations

import re
import hashlib
import hmac
import json
import time
import uuid
from collections.abc import Callable, Mapping
from typing import Any
from urllib.parse import quote, urlsplit


GATEWAY_ROOT = "https://ai-gateway.dspprod.bis.sie.sony.com"
DEFAULT_GATEWAY_MODEL = "claude-sonnet-5"
SERVICE_KEY_ENDPOINT = "https://gateway.ai.studios.playstation.com/anthropic/v1/messages"
DESKTOP_RELAY_ORIGIN = "https://d2g6ecyqtt65xu.cloudfront.net"
DESKTOP_RELAY_APP_IDS = {"testrun-app", "report-app"}
DESKTOP_RELAY_MAX_BYTES = 8 * 1024 * 1024
DEFAULT_GATEWAY_URL = GATEWAY_ROOT + "/sbg/anthropic/v1/messages"
DEFAULT_GEMINI_PROJECT = "sie-gcp-pss-ai-prod"
GATEWAY_HOSTS = {"gateway.ai.studios.playstation.com", "ai-gateway.dspprod.bis.sie.sony.com"}
RETIRED_DEFAULT_MODELS = {"claude-sonnet-4-5-20250929", "claude-sonnet-4-5"}


def resolve_gateway_model(model: str | None) -> str:
    value = str(model or "").strip()
    return DEFAULT_GATEWAY_MODEL if not value or value in RETIRED_DEFAULT_MODELS else value


def model_protocol(model: str) -> str:
    value = model.lower()
    if "gemini" in value:
        return "gemini"
    if value.startswith(("gpt-", "chatgpt-")) or re.match(r"^o\d(?:-|$)", value):
        return "responses"
    return "anthropic"


def resolve_gateway_target(
    model: str | None,
    endpoint: str | None = None,
    project_id: str | None = None,
) -> tuple[str, str, str]:
    """Migrate known gateway URLs; retain explicitly configured custom servers."""
    model = resolve_gateway_model(model)
    endpoint = str(endpoint or "").strip()
    parsed = urlsplit(endpoint or GATEWAY_ROOT)
    protocol = model_protocol(model)
    if parsed.hostname in GATEWAY_HOSTS:
        if protocol == "responses":
            endpoint = GATEWAY_ROOT + "/sbg/openai/v1/responses"
        elif protocol == "gemini":
            existing_project = re.search(r"/projects/([^/]+)/", parsed.path)
            project = project_id or (existing_project.group(1) if existing_project else DEFAULT_GEMINI_PROJECT)
            endpoint = (
                GATEWAY_ROOT + "/sbg/gemini/v1/projects/" + quote(project, safe="-_")
                + "/locations/global/publishers/google/models/" + quote(model, safe="-_.")
                + ":generateContent"
            )
        else:
            endpoint = DEFAULT_GATEWAY_URL
    else:
        path = parsed.path.rstrip("/").lower()
        if path.endswith("/chat/completions"):
            protocol = "chat"
        elif path.endswith("/responses"):
            protocol = "responses"
        elif ":generatecontent" in path:
            protocol = "gemini"
        elif path.endswith("/messages"):
            protocol = "anthropic"
    if not endpoint or urlsplit(endpoint).scheme not in {"http", "https"}:
        raise ValueError("SIE AI Gateway URL must be an HTTP or HTTPS endpoint.")
    return model, endpoint, protocol


def build_gateway_request(
    prompt: str,
    token: str,
    model: str | None = None,
    endpoint: str | None = None,
    max_output_tokens: int = 512,
    temperature: float = 0.2,
    project_id: str | None = None,
    instructions: str = "",
) -> dict[str, Any]:
    model, endpoint, protocol = resolve_gateway_target(model, endpoint, project_id)
    token = str(token or "").strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    if not token:
        raise ValueError("Missing SIE AI Gateway token. Set SBG_TOKEN using gimme-ai-creds --org sbg --quiet.")
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    if protocol == "responses":
        body: dict[str, Any] = {"model": model, "input": prompt, "max_output_tokens": max_output_tokens}
        if instructions:
            body["instructions"] = instructions
    elif protocol == "gemini":
        body = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"maxOutputTokens": max_output_tokens, "temperature": temperature},
        }
        if instructions:
            body["systemInstruction"] = {"parts": [{"text": instructions}]}
    elif protocol == "chat":
        messages = ([{"role": "system", "content": instructions}] if instructions else [])
        messages.append({"role": "user", "content": prompt})
        body = {"model": model, "messages": messages, "max_tokens": max_output_tokens, "temperature": temperature}
    else:
        headers["anthropic-version"] = "2023-06-01"
        body = {
            "model": model, "messages": [{"role": "user", "content": prompt}],
            "max_tokens": max_output_tokens,
        }
        if not re.match(r"^claude-sonnet-5(?:-|$)", model, re.IGNORECASE):
            body["temperature"] = temperature
        if instructions:
            body["system"] = instructions
    return {"url": endpoint, "headers": headers, "json": body, "model": model, "protocol": protocol}


def extract_gateway_text(data: dict[str, Any]) -> str:
    """Read native provider text without treating reasoning or tool output as text."""
    if data.get("error") or data.get("status") in {"failed", "cancelled"}:
        raise RuntimeError("SIE AI Gateway returned an unsuccessful response.")
    parts: list[str] = []
    for item in data.get("output") or []:
        if not isinstance(item, dict) or item.get("type") != "message":
            continue
        for part in item.get("content") or []:
            if isinstance(part, dict) and part.get("type") in {"output_text", "text"} and part.get("text"):
                parts.append(str(part["text"]))
    for part in data.get("content") or []:
        if isinstance(part, dict) and part.get("type", "text") == "text" and part.get("text"):
            parts.append(str(part["text"]))
    for candidate in data.get("candidates") or []:
        for part in (candidate.get("content") or {}).get("parts") or []:
            if isinstance(part, dict) and not part.get("thought") and part.get("text"):
                parts.append(str(part["text"]))
    for choice in data.get("choices") or []:
        content = (choice.get("message") or {}).get("content")
        if isinstance(content, str):
            parts.append(content)
        elif isinstance(content, list):
            parts.extend(str(part["text"]) for part in content if isinstance(part, dict) and part.get("text"))
        break
    if not parts and isinstance(data.get("output_text"), str):
        parts.append(data["output_text"])
    text = "\n".join(part.strip() for part in parts if part.strip()).strip()
    if not text:
        raise RuntimeError("SIE AI Gateway response did not include text output.")
    return text


def gateway_error(status: int) -> str:
    if status in {401, 403}:
        return f"SIE AI Gateway token was rejected (HTTP {status}). Refresh SBG_TOKEN with gimme-ai-creds --org sbg --quiet."
    if status == 404:
        return "SIE AI Gateway endpoint or model was not found (HTTP 404). Check the SIE model catalog and gateway URL."
    if status == 429:
        return "SIE AI Gateway rate limit reached (HTTP 429). Try again shortly."
    return f"SIE AI Gateway request failed (HTTP {status})."


def resolve_gateway_service_key(environment: Mapping[str, str]) -> str:
    preferred = str(environment.get("AI_API_KEY_ENV_VAR") or "").strip()
    user_tokens = {str(environment.get(name) or "").strip() for name in ("SBG_TOKEN", "SIE_GATEWAY_TOKEN")} - {""}
    for name in ("SIE_GATEWAY_SERVICE_KEY", preferred, "AI_GATEWAY_API_KEY", "PSSAI_API_KEY", "AI_API_KEY"):
        if name.upper() in {"SBG_TOKEN", "SIE_GATEWAY_TOKEN"}:
            continue
        key = str(environment.get(name) or "").strip() if name else ""
        if key and key not in user_tokens:
            return key
    return ""


def _service_key_body(prompt: str, max_output_tokens: int, instructions: str) -> dict[str, Any]:
    body: dict[str, Any] = {
        "model": DEFAULT_GATEWAY_MODEL,
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": max_output_tokens,
    }
    if instructions:
        body["system"] = instructions
    return body


def build_service_key_request(
    prompt: str, application_key: str, max_output_tokens: int = 512, instructions: str = "",
) -> dict[str, Any]:
    key = str(application_key or "").strip()
    if not key:
        raise ValueError("The PlayStation AI application key is not configured.")
    return {
        "url": SERVICE_KEY_ENDPOINT, "model": DEFAULT_GATEWAY_MODEL, "protocol": "anthropic",
        "headers": {"Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01"},
        "json": _service_key_body(prompt, max_output_tokens, instructions),
    }


def _gateway_result(data: dict[str, Any], model: str) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise RuntimeError("SIE AI Gateway returned an invalid response.")
    return {
        "text": extract_gateway_text(data), "usage": data.get("usage") or data.get("usageMetadata") or {},
        "model": model, "data": data,
    }


def create_desktop_relay_adapter(
    application_key: str, app_id: str, *, post: Callable[..., Any] | None = None,
    get: Callable[..., Any] | None = None, timeout_seconds: float = 240,
    poll_interval_seconds: float = 1.5, max_polls: int = 160,
    monotonic: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep,
) -> Callable[[dict[str, Any]], dict[str, Any]]:
    """Bind a derived application credential to the approved desktop job broker."""
    import requests

    key = str(application_key or "").strip()
    if not key or app_id not in DESKTOP_RELAY_APP_IDS:
        raise ValueError("The PlayStation AI fallback connection is not configured.")
    message = f"sie-desktop-ai-relay:v1\n{DESKTOP_RELAY_ORIGIN}\n{app_id}".encode("utf-8")
    bearer = hmac.new(key.encode("utf-8"), message, hashlib.sha256).hexdigest()
    headers = {"Authorization": "Bearer " + bearer, "Content-Type": "application/json"}
    submit_post, status_get = post or requests.post, get or requests.get

    def adapter(payload: dict[str, Any]) -> dict[str, Any]:
        deadline = monotonic() + min(max(float(timeout_seconds), 1), 300)

        def call(route: str, method: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
            remaining = deadline - monotonic()
            if remaining <= 0:
                raise RuntimeError("The PlayStation AI fallback request timed out.")
            options: dict[str, Any] = {"headers": headers, "timeout": min(15, remaining), "allow_redirects": False, "stream": True}
            if body is not None:
                if len(json.dumps(body, ensure_ascii=True).encode("utf-8")) > DESKTOP_RELAY_MAX_BYTES:
                    raise RuntimeError("The PlayStation AI fallback request is too large.")
                options["json"] = body
            result = (submit_post if method == "POST" else status_get)(DESKTOP_RELAY_ORIGIN + route, **options)
            try:
                if not 200 <= result.status_code < 300:
                    raise RuntimeError("The PlayStation AI fallback connection rejected the request.")
                try:
                    declared_size = int(result.headers.get("Content-Length") or "0")
                except ValueError:
                    declared_size = 0
                if declared_size > DESKTOP_RELAY_MAX_BYTES:
                    raise RuntimeError("The PlayStation AI fallback response is too large.")
                content = bytearray()
                for chunk in result.iter_content(chunk_size=8192):
                    content.extend(chunk)
                    if len(content) > DESKTOP_RELAY_MAX_BYTES or monotonic() > deadline:
                        raise RuntimeError("The PlayStation AI fallback response exceeded its limit.")
                data = json.loads(content)
            finally:
                result.close()
            if not isinstance(data, dict):
                raise RuntimeError("The PlayStation AI fallback returned an invalid response.")
            return data

        submitted = call("/api/desktop-ai/submit", "POST", {"requestId": str(uuid.uuid4()), "body": payload["body"]})
        if submitted.get("status") == "completed" and isinstance(submitted.get("response"), dict):
            return submitted["response"]
        if submitted.get("status") not in {"queued", "running"}:
            raise RuntimeError("The PlayStation AI fallback could not accept the request.")
        job_id = submitted.get("jobId")
        if not isinstance(job_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", job_id):
            raise RuntimeError("The PlayStation AI fallback returned an invalid job.")
        for _ in range(min(max(int(max_polls), 1), 200)):
            status = call("/api/desktop-ai/status?jobId=" + quote(job_id, safe=""), "GET")
            if status.get("status") == "completed":
                if not isinstance(status.get("response"), dict):
                    raise RuntimeError("The PlayStation AI fallback returned an invalid response.")
                return status["response"]
            if status.get("status") not in {"queued", "running", "processing"}:
                raise RuntimeError("The PlayStation AI fallback could not complete the request.")
            remaining = deadline - monotonic()
            if remaining <= 0:
                break
            sleep(min(max(float(poll_interval_seconds), 0), 5, remaining))
        raise RuntimeError("The PlayStation AI fallback request timed out.")

    return adapter


def _request_relay(
    relay_adapter: Callable[[dict[str, Any]], dict[str, Any]], prompt: str,
    max_output_tokens: int, instructions: str,
) -> dict[str, Any]:
    # Only provider content crosses this boundary; the broker supplies its own
    # authentication and never receives a direct key or a user's SSO token.
    try:
        data = relay_adapter({
            "body": _service_key_body(prompt, max_output_tokens, instructions),
            "model": DEFAULT_GATEWAY_MODEL, "protocol": "anthropic",
        })
    except Exception:
        raise RuntimeError("The PlayStation AI fallback connection failed. Check that the connector is available.") from None
    return _gateway_result(data, DEFAULT_GATEWAY_MODEL)


def request_gateway(
    prompt: str, *, application_key: str = "", token: str = "", model: str | None = None,
    endpoint: str | None = None, max_output_tokens: int = 512, project_id: str | None = None,
    instructions: str = "", timeout_seconds: int = 180, attempts: int = 3,
    temperature: float = 0.2,
    post: Callable[..., Any] | None = None, refresh_token: Callable[[], str] | None = None,
    relay_adapter: Callable[[dict[str, Any]], dict[str, Any]] | None = None, app_id: str = "",
) -> dict[str, Any]:
    """Use the configured application key, a connector, or the per-user SSO path."""
    import requests

    application_key = str(application_key or "").strip()
    if relay_adapter is None and application_key and app_id:
        relay_adapter = create_desktop_relay_adapter(application_key, app_id, post=post)
    if not application_key and callable(relay_adapter):
        return _request_relay(relay_adapter, prompt, max_output_tokens, instructions)
    if application_key:
        request = build_service_key_request(prompt, application_key, max_output_tokens, instructions)
    else:
        model, endpoint, _ = resolve_gateway_target(model, endpoint, project_id)
        target = urlsplit(endpoint)
        if (target.scheme != "https" or target.hostname != "ai-gateway.dspprod.bis.sie.sony.com"
                or target.port not in (None, 443) or target.username or target.password):
            raise RuntimeError("SIE AI sign-in can only be used with the official SIE AI Gateway endpoint.")
        if not token:
            raise RuntimeError("Sign in to the SIE AI Gateway from the app before using AI. A current Okta token is required.")
        request = build_gateway_request(
            prompt, token, model=model, endpoint=endpoint, max_output_tokens=max_output_tokens,
            project_id=project_id, instructions=instructions, temperature=temperature,
        )
    post = post or requests.post
    refreshed = False
    for attempt in range(1, max(1, attempts) + 1):
        try:
            response = post(
                request["url"], headers=request["headers"], json=request["json"],
                timeout=timeout_seconds, allow_redirects=False,
            )
            if not application_key and response.status_code == 401 and not refreshed and refresh_token:
                refreshed = True
                request["headers"]["Authorization"] = "Bearer " + refresh_token()
                response = post(
                    request["url"], headers=request["headers"], json=request["json"],
                    timeout=timeout_seconds, allow_redirects=False,
                )
            if 300 <= response.status_code < 400:
                raise RuntimeError("SIE AI Gateway redirects are not allowed. Check the gateway endpoint.")
            if application_key and (response.status_code in {401, 403, 404, 408, 410, 429} or response.status_code >= 500):
                if callable(relay_adapter):
                    return _request_relay(relay_adapter, prompt, max_output_tokens, instructions)
                if response.status_code in {401, 403}:
                    raise RuntimeError("The PlayStation AI application key was rejected and no fallback connector is configured.")
            if response.status_code in {401, 403, 404, 410}:
                raise RuntimeError(gateway_error(response.status_code))
            response.raise_for_status()
            break
        except requests.exceptions.RequestException as exc:
            status = getattr(getattr(exc, "response", None), "status_code", None)
            if application_key and callable(relay_adapter) and (not status or status in {408, 429} or status >= 500):
                return _request_relay(relay_adapter, prompt, max_output_tokens, instructions)
            if status and status not in {408, 429, 500, 502, 503, 504}:
                raise RuntimeError(gateway_error(status)) from None
            if attempt >= max(1, attempts):
                if status:
                    raise RuntimeError(gateway_error(status)) from None
                raise RuntimeError("SIE AI Gateway could not be reached. Check your network connection and try again.") from None
            time.sleep(min(2 * attempt, 6))
    try:
        result = response.json()
    except ValueError:
        raise RuntimeError("SIE AI Gateway returned an invalid response.") from None
    return _gateway_result(result, request["model"])
