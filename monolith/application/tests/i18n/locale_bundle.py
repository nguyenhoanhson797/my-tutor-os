"""The web app's runtime locale bundle, shared by the locale suites.

``i18n/init.ts`` builds the ``app`` namespace by merging, in this order, the
core ``app.json``, the core ``settings.json`` and the twelve per-surface
catalogs under ``catalogs/``. ``scripts/i18n_parity.mjs`` and
``tests/helpers/locale-files.ts`` read the same union.

A suite that reads one file measures a shape the app never serves. The catalog
split moves identity-only entries out of the core files per locale, so
``app.json`` alone carries a different key set in each locale: the tests here
have to compare what i18next actually receives.

``load_locale_bundle`` mirrors that merge, and requires all twelve catalog
files, so a locale that loses one fails here instead of silently serving a
half-loaded namespace.
"""

from __future__ import annotations

import json
import pathlib

WEB = pathlib.Path(__file__).resolve().parents[2] / "web"

# Must match SURFACES in scripts/i18n_parity.mjs, the imports in i18n/init.ts
# and tests/locale-catalog-split.spec.ts. Every locale ships all twelve, even
# when a surface has no identity-only entry there (the file is `{}`).
SURFACES = (
    "app-root",
    "design",
    "learner",
    "market",
    "multi",
    "operator",
    "other",
    "platform",
    "settings",
    "shell",
    "studio",
    "unused",
)


def _read(file: pathlib.Path) -> dict[str, str]:
    return json.loads(file.read_text(encoding="utf-8"))


def load_locale_bundle(locale: str, web_root: pathlib.Path = WEB) -> dict[str, str]:
    """Core ``app.json``, then core ``settings.json``, then the surface catalogs."""
    directory = web_root / "locales" / locale
    entries = _read(directory / "app.json")
    entries.update(_read(directory / "settings.json"))
    for surface in SURFACES:
        catalog = directory / "catalogs" / f"{surface}.json"
        if not catalog.is_file():
            raise FileNotFoundError(f"{locale} is missing locales/{locale}/catalogs/{surface}.json")
        entries.update(_read(catalog))
    return entries
