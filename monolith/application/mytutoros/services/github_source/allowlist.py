"""Repository allowlist for GitHub KB sources (audit F-167bd53ce7).

GitHub source syncs use the deployment ``GITHUB_TOKEN``, so without a bound on
which repositories may be synced any user who can write a KB could fetch any
private repository that token can read. ``MYTUTOROS_GITHUB_REPO_ALLOWLIST`` is
a comma/space-separated list of ``owner/repo`` entries (case-insensitive,
``owner/*`` allows a whole organization).

The policy is enforced at two points:

* registration (``KnowledgeBaseManager.add_github_source``), before anything is
  stored or any HTTP call is made;
* sync (``sync.sync_source``), before the first GitHub client call, so an
  already-stored source cannot fetch when the allowlist no longer permits it.

On an authentication-enabled host an unset/empty allowlist fails closed for
both registration and sync. On the AUTH-off single-operator desktop an unset
allowlist keeps the legacy allow-all behaviour; a configured allowlist is
enforced there too.
"""

from __future__ import annotations

import logging
import os
import re
import threading

logger = logging.getLogger(__name__)

ENV_VAR = "MYTUTOROS_GITHUB_REPO_ALLOWLIST"

ERROR_CODE_ALLOWLIST_NOT_CONFIGURED = "github_repo_allowlist_not_configured"
ERROR_CODE_REPO_NOT_ALLOWLISTED = "github_repo_not_allowlisted"

_ALLOWLIST_SPLIT = re.compile(r"[,\s]+")
_SEGMENT = re.compile(r"^[A-Za-z0-9._-]+$")
_FORBIDDEN_SEGMENTS = {".", ".."}


class GitHubRepoNotAllowedError(Exception):
    """Raised when a GitHub repository is refused by the allowlist policy."""

    def __init__(self, code: str, message: str, *, status_code: int = 403) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


def normalize_repo(repo: str) -> str:
    """Apply the same cleanup the KB manager has always applied to a repo string.

    Strips surrounding whitespace/trailing slashes, a trailing ``.git``, a
    ``github.com/`` URL prefix and leading/trailing slashes. Case is preserved
    for storage; comparisons lower-case it.
    """
    repo_clean = (repo or "").strip().rstrip("/")
    if repo_clean.endswith(".git"):
        repo_clean = repo_clean[:-4]
    if "github.com/" in repo_clean:
        repo_clean = repo_clean.split("github.com/", 1)[-1]
    return repo_clean.strip("/")


def parse_repo(repo: str) -> tuple[str, str] | None:
    """Return the lower-cased ``(owner, repo)`` of a parseable repo string.

    Uses :func:`normalize_repo` so ``https://github.com/Owner/Repo.git`` and
    ``owner/repo`` compare equal. Returns ``None`` when the cleaned string is
    not exactly two valid path segments.
    """
    cleaned = normalize_repo(repo)
    parts = cleaned.split("/")
    if len(parts) != 2:
        return None
    owner, name = parts
    if not _valid_segment(owner) or not _valid_segment(name):
        return None
    return owner.lower(), name.lower()


def _valid_segment(segment: str) -> bool:
    return (
        bool(segment)
        and segment not in _FORBIDDEN_SEGMENTS
        and _SEGMENT.fullmatch(segment) is not None
    )


def _parse_allowlist_entry(token: str) -> tuple[str, str] | None:
    entry = token.strip().rstrip("/")
    if not entry:
        return None
    parts = entry.split("/")
    if len(parts) != 2:
        return None
    owner, name = parts
    if not _valid_segment(owner):
        return None
    if name == "*":
        return owner.lower(), "*"
    if not _valid_segment(name):
        return None
    return owner.lower(), name.lower()


_warn_lock = threading.Lock()
_warned_auth_on_unset = False
_warned_auth_off_unset = False
_warned_invalid_entries: set[str] = set()


def _warn_auth_on_unset_once() -> None:
    global _warned_auth_on_unset
    with _warn_lock:
        if _warned_auth_on_unset:
            return
        _warned_auth_on_unset = True
    logger.warning(
        "%s is not set on an authentication-enabled deployment; GitHub source "
        "registration and sync are refused until the operator sets %s "
        "(comma- or space-separated owner/repo entries; owner/* allows a whole organization).",
        ENV_VAR,
        ENV_VAR,
    )


def _warn_auth_off_unset_once() -> None:
    global _warned_auth_off_unset
    with _warn_lock:
        if _warned_auth_off_unset:
            return
        _warned_auth_off_unset = True
    logger.warning(
        "%s is not set and authentication is disabled (single-operator desktop "
        "carve-out); GitHub source registration and sync allow all repositories. "
        "Set %s to restrict GitHub sources to explicit owner/repo entries.",
        ENV_VAR,
        ENV_VAR,
    )


def _warn_invalid_entry_once(token: str) -> None:
    with _warn_lock:
        if token in _warned_invalid_entries:
            return
        _warned_invalid_entries.add(token)
    logger.warning(
        "Ignoring invalid %s entry %r; expected owner/repo or owner/*",
        ENV_VAR,
        token[:100],
    )


def _load_patterns() -> tuple[bool, tuple[tuple[str, str], ...]]:
    """Return ``(configured, patterns)`` for the current environment value.

    ``configured`` is False only when the env var is absent or blank; a set value
    with no valid entries is still configured and therefore denies every repo
    (fail closed).
    """
    raw = os.environ.get(ENV_VAR)
    if raw is None or not raw.strip():
        return False, ()
    patterns: list[tuple[str, str]] = []
    for token in _ALLOWLIST_SPLIT.split(raw.strip()):
        if not token:
            continue
        parsed = _parse_allowlist_entry(token)
        if parsed is None:
            _warn_invalid_entry_once(token)
            continue
        patterns.append(parsed)
    return True, tuple(patterns)


def _auth_enabled() -> bool:
    """Read the deployment auth switch the same way other services do.

    Uses ``multi_user.context.auth_enabled()``, which reads
    ``services.auth.AUTH_ENABLED`` live and fails closed on a broken read.
    """
    try:
        from mytutoros.multi_user.context import auth_enabled

        return bool(auth_enabled())
    except Exception:  # noqa: BLE001 - fail closed: never widen on a broken read
        return True


def _refusal_for(repo: str) -> GitHubRepoNotAllowedError | None:
    auth_on = _auth_enabled()
    configured, patterns = _load_patterns()
    if not configured:
        if auth_on:
            _warn_auth_on_unset_once()
            return GitHubRepoNotAllowedError(
                ERROR_CODE_ALLOWLIST_NOT_CONFIGURED,
                f"GitHub source refused: {ENV_VAR} is not set on this "
                "authentication-enabled deployment. The operator must set "
                f"{ENV_VAR} (comma- or space-separated owner/repo entries; "
                "owner/* allows a whole organization) to restore GitHub source "
                "registration and sync.",
            )
        _warn_auth_off_unset_once()
        return None

    parsed = parse_repo(repo)
    if parsed is None:
        shown = (repo or "").strip()[:200]
        return GitHubRepoNotAllowedError(
            ERROR_CODE_REPO_NOT_ALLOWLISTED,
            f"GitHub source refused: {shown!r} is not a parseable GitHub "
            "repository; expected owner/repo (for example acme/docs). "
            f"Check {ENV_VAR}.",
        )
    owner, name = parsed
    for pattern_owner, pattern_name in patterns:
        if owner == pattern_owner and (pattern_name == "*" or name == pattern_name):
            return None
    normalized = normalize_repo(repo)
    return GitHubRepoNotAllowedError(
        ERROR_CODE_REPO_NOT_ALLOWLISTED,
        f"GitHub source refused: repository '{normalized}' is not permitted by "
        f"{ENV_VAR}. The operator must add it to {ENV_VAR} (comma- or "
        "space-separated owner/repo entries; owner/* allows a whole "
        "organization) to restore sync for this source.",
    )


def ensure_repo_allowed(repo: str) -> None:
    """Raise :class:`GitHubRepoNotAllowedError` unless *repo* is permitted.

    Must run before storing a source or making any GitHub HTTP call.
    """
    refusal = _refusal_for(repo)
    if refusal is not None:
        raise refusal
