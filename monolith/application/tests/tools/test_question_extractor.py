from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys
import types


def _load_question_extractor_module():
    module_path = (
        Path(__file__).resolve().parents[2]
        / "mytutoros"
        / "tools"
        / "question"
        / "question_extractor.py"
    )

    stubbed_modules = {
        "mytutoros.services.config": {"get_agent_params": lambda *_args, **_kwargs: {}},
        "mytutoros.services.llm": {"complete": lambda *_args, **_kwargs: None},
        "mytutoros.services.llm.capabilities": {
            "supports_response_format": lambda *_args, **_kwargs: False
        },
        "mytutoros.services.llm.config": {"get_llm_config": lambda: None},
        "mytutoros.utils.json_parser": {"parse_json_response": lambda *_args, **_kwargs: {}},
    }

    original_modules: dict[str, types.ModuleType | None] = {}
    for module_name, attributes in stubbed_modules.items():
        original_modules[module_name] = sys.modules.get(module_name)
        module = types.ModuleType(module_name)
        for attr_name, value in attributes.items():
            setattr(module, attr_name, value)
        sys.modules[module_name] = module

    try:
        spec = importlib.util.spec_from_file_location("question_extractor_under_test", module_path)
        assert spec and spec.loader
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    finally:
        for module_name, original_module in original_modules.items():
            if original_module is None:
                sys.modules.pop(module_name, None)
            else:
                sys.modules[module_name] = original_module


def test_load_parsed_paper_supports_nested_hybrid_auto_output(tmp_path: Path) -> None:
    question_extractor = _load_question_extractor_module()
    paper_dir = tmp_path / "mimic_exam"
    parsed_dir = paper_dir / "hybrid_auto"
    images_dir = parsed_dir / "images"
    images_dir.mkdir(parents=True)

    markdown_path = parsed_dir / "exam.md"
    markdown_path.write_text("# Exam content", encoding="utf-8")

    content_list_path = parsed_dir / "exam_content_list.json"
    content_list_path.write_text(
        json.dumps([{"type": "text", "text": "Question 1"}], ensure_ascii=False),
        encoding="utf-8",
    )

    (images_dir / "figure.png").write_text("image-bytes", encoding="utf-8")

    markdown_content, content_list, discovered_images_dir = question_extractor.load_parsed_paper(
        paper_dir
    )

    assert markdown_content == "# Exam content"
    assert content_list == [{"type": "text", "text": "Question 1"}]
    assert discovered_images_dir == images_dir


def test_discovery_never_follows_symlink_outside_the_paper_dir(tmp_path: Path) -> None:
    """Audit F-6b44ae47ba: a symlinked subdir escaping the paper dir must not
    be selected as the content dir, even when it sorts first."""
    import pytest

    question_extractor = _load_question_extractor_module()
    paper_dir = tmp_path / "mimic_exam"
    real_dir = paper_dir / "zz_real"
    real_dir.mkdir(parents=True)
    (real_dir / "exam.md").write_text("# Inside content", encoding="utf-8")

    outside_dir = tmp_path / "outside"
    outside_dir.mkdir()
    (outside_dir / "secret.md").write_text("# Outside content", encoding="utf-8")
    try:
        (paper_dir / "aa_link").symlink_to(outside_dir, target_is_directory=True)
    except OSError:
        pytest.skip("symlink creation not permitted on this platform")

    markdown_content, _content_list, _images = question_extractor.load_parsed_paper(paper_dir)

    assert markdown_content == "# Inside content"
