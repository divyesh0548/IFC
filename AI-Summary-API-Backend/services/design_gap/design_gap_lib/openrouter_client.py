from __future__ import annotations

import json
import time
from typing import Any

import requests

from .config import Settings
from .prompts import SYSTEM_PROMPT, build_user_prompt, collect_check_answers, normalize_ai_results


class OpenRouterError(RuntimeError):
    def __init__(self, message: str, usage: dict[str, Any] | None = None):
        super().__init__(message)
        self.usage = usage


def review_control(
    settings: Settings,
    payload: dict[str, Any],
    eligible_checks: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any] | None]:
    """
    Review one control, retrying only checks without a usable verdict.
    Returns (normalized_results, usage_meta, raw_ai_json).
    """
    if not eligible_checks:
        return (
            [],
            {"skipped": True, "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
            None,
        )

    url = f"{settings.openrouter_base_url}/chat/completions"
    headers = {
        "Authorization": f"Bearer {settings.openrouter_api_key}",
        "Content-Type": "application/json",
    }
    if settings.http_referer:
        headers["HTTP-Referer"] = settings.http_referer
    if settings.app_title:
        headers["X-Title"] = settings.app_title

    # Leave headroom for the Node client's 180-second request timeout.
    deadline = time.monotonic() + 165
    answers: dict[str, dict[str, Any]] = {}
    pending = {check["id"] for check in eligible_checks}
    totals = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    chars = 0
    model = settings.model
    attempts = 0
    raw_ai: dict[str, Any] = {}
    last_error = "Model returned no usable response."
    max_tokens = settings.max_tokens

    for attempt in range(3):
        remaining = deadline - time.monotonic()
        if not pending or remaining < 5:
            break
        checks = [check for check in payload["checks"] if check["id"] in pending]
        prompt = build_user_prompt({**payload, "checks": checks})
        body = {
            "model": settings.model,
            "temperature": settings.temperature if attempt == 0 else 0,
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": prompt},
            ],
        }
        attempts += 1
        try:
            resp = requests.post(url, headers=headers, json=body, timeout=remaining)
            if resp.status_code >= 400:
                last_error = f"OpenRouter HTTP {resp.status_code}"
                if resp.status_code not in {408, 500, 502, 503, 504}:
                    break
                if attempt < 2:
                    time.sleep(2 ** attempt)
                continue
            data = resp.json()
            usage = data.get("usage") or {}
            for key in totals:
                totals[key] += int(usage.get(key) or 0)
            model = data.get("model") or model
            choice = data["choices"][0]
            content = choice["message"]["content"]
            if not isinstance(content, str):
                raise OpenRouterError("Missing model content")
            chars += len(content)
            if choice.get("finish_reason") == "length":
                max_tokens = max(max_tokens, min(7000, max_tokens * 2))
            parsed = _parse_json_content(content)
        except (requests.RequestException, OpenRouterError, ValueError, TypeError,
                KeyError, IndexError, AttributeError) as exc:
            last_error = f"Could not read OpenRouter response ({type(exc).__name__})"
            continue

        recovered = collect_check_answers(parsed, pending)
        answers.update(recovered)
        pending.difference_update(recovered)
        # A partial response's summary cannot describe the combined verdict.
        if not pending and len(recovered) == len(eligible_checks) and isinstance(parsed, dict):
            raw_ai = dict(parsed)
        if not pending:
            break

    meta = {
        "skipped": False,
        "model": model,
        **totals,
        "attempts": attempts,
        "raw_content_chars": chars,
    }
    if not answers:
        raise OpenRouterError(last_error, usage=meta)

    raw_ai["results"] = [answers[c["id"]] for c in eligible_checks if c["id"] in answers]
    results, control_design_status, summary = normalize_ai_results(raw_ai, eligible_checks)
    raw_ai.update(control_design_status=control_design_status, summary=summary)
    meta.update(control_design_status=control_design_status, summary=summary)
    return results, meta, raw_ai


def _parse_json_content(content: str) -> dict[str, Any] | list[Any]:
    text = (content or "").strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise OpenRouterError(f"Model returned non-JSON content: {text[:500]}") from exc
