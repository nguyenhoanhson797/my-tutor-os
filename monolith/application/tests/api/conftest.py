"""Standalone-collection bootstrap for the api suites.

``test_upload_off_event_loop`` imports ``mytutoros.api.routers.knowledge``,
which loads ``main.yaml`` at import time (``knowledge.py`` module level).
In a fresh checkout the runtime settings directory has no ``main.yaml``
yet, so collecting this directory on its own failed with
``FileNotFoundError``. Same pattern (and fix) as
``tests/i18n/conftest.py`` (#392): if the resolved settings directory
has no ``main.yaml``, run the same startup initialization the launcher
runs. When the file already exists it is a no-op and nothing is rewritten.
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
