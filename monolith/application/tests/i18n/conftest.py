"""Standalone-collection bootstrap for the i18n suites.

``test_german_locale`` and ``test_ukrainian_locale`` import
``mytutoros.api.routers.quiz_judge``, which loads ``main.yaml`` at import
time. In a fresh checkout ``data/user/settings/main.yaml`` does not exist
yet, so collecting this directory on its own failed with
``FileNotFoundError``. The whole-tree run masked that: collection imports
other suites first, and their import chains bootstrap the runtime settings
files (``init_user_directories`` writes the default ``main.yaml``).

This conftest makes the bootstrap explicit and local: if the resolved
settings directory has no ``main.yaml``, run the same startup
initialization the launcher runs. When the file already exists (whole-tree
runs, developer checkouts) it is a no-op and nothing is rewritten.
"""

from __future__ import annotations

from mytutoros.services.config.loader import get_runtime_settings_dir


def _ensure_main_yaml() -> None:
    if (get_runtime_settings_dir() / "main.yaml").is_file():
        return
    from mytutoros.runtime.home import get_runtime_home
    from mytutoros.services.setup import init_user_directories

    init_user_directories(get_runtime_home())


_ensure_main_yaml()
