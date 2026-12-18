"""Secret/config helpers.

This repo intentionally does **not** store credentials in source control.

Set the required environment variables before running backend scripts.
See: `Base/credentials.example.env`
"""

from __future__ import annotations

import os
import sys
from pathlib import Path


_ENV_LOADED = False


def _load_env_file(path: Path) -> None:
    """Load KEY=VALUE pairs from a simple .env-style file into os.environ."""

    if not path.exists() or not path.is_file():
        return

    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def _ensure_env_loaded() -> None:
    """Best-effort load of local env files for packaged or script runs."""

    global _ENV_LOADED
    if _ENV_LOADED:
        return

    candidates: list[Path] = []

    # Working directory: useful for local runs or when a .env is placed next to the exe.
    cwd = Path.cwd()
    candidates.extend([cwd / ".env", cwd / "credentials.env"])

    # Script location: Base/credentials.env for repo runs.
    if "__file__" in globals():
        base_dir = Path(__file__).resolve().parent
        candidates.extend([base_dir / ".env", base_dir / "credentials.env"])

    # PyInstaller onefile/onedir: look next to the executable.
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        # EXE location (often resources/Base/exe in packaged app).
        candidates.extend([exe_dir / ".env", exe_dir / "credentials.env"])
        # Parent directories cover packaged layouts where credentials are staged in Base/.
        parent = exe_dir.parent
        for _ in range(4):
            candidates.extend([parent / ".env", parent / "credentials.env"])
            if parent == parent.parent:
                break
            parent = parent.parent

    for path in candidates:
        _load_env_file(path)

    _ENV_LOADED = True


def require_env(name: str) -> str:
    """Return environment variable value or raise a helpful error."""

    _ensure_env_loaded()
    value = os.getenv(name)
    if name == "CONFLUENCE_TOKEN":
        value = os.getenv("CONFLUENCE_API_TOKEN") or os.getenv("CONFLUENCE_API_KEY") or value
    # Compatibility alias used by some AI gateway docs/configs.
    if not value and name == "AI_API_KEY":
        value = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or os.getenv("PSSAI_API_KEY")
    if not value and name == "GEMINI_API_KEY":
        value = os.getenv("AI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    if value:
        return value

    raise RuntimeError(
        f"Missing required environment variable: {name}. "
        "Populate your environment (or copy Base/credentials.example.env to a local .env file) "
        "before running."
    )
