"""Audit F1/F5 — document parsing ceilings and the question-extractor path gate.

F1: ParseService now bounds wall-clock time, input size, and PDF page count
for every engine. F5: extract_questions_from_paper refuses directories outside
the linked-folder allowlist for non-privileged callers.
"""

from __future__ import annotations

from pathlib import Path
import time
from types import SimpleNamespace

import pymupdf
import pytest

from mytutoros.services.parsing import cache
from mytutoros.services.parsing.base import ReadinessReport
import mytutoros.services.parsing.service as svc_mod
from mytutoros.services.parsing.service import ParseService
from mytutoros.services.parsing.signature import ParserSignature
from mytutoros.services.parsing.types import ParserError
from mytutoros.tools.question import question_extractor


class _FakeParser:
    name = "fake"
    needs_local_models = False

    def __init__(
        self,
        *,
        sleep_seconds: float = 0.0,
        config: object | None = None,
        calls: list[Path] | None = None,
    ) -> None:
        self.sleep_seconds = sleep_seconds
        self._config = {} if config is None else config
        self.calls = calls if calls is not None else []

    @classmethod
    def is_available(cls) -> bool:
        return True

    def resolve_config(self):
        return self._config

    def supported_formats(self) -> frozenset[str]:
        return frozenset({".pdf", ".md", ".txt"})

    def signature(self, _config) -> ParserSignature:
        return ParserSignature.build("fake", "1", {"v": "v1"})

    def is_ready(self, _config) -> ReadinessReport:
        return ReadinessReport(ready=True)

    def parse(self, source_path: Path, workdir: Path, *, config, on_output=None) -> None:
        self.calls.append(source_path)
        if self.sleep_seconds:
            time.sleep(self.sleep_seconds)
        (workdir / f"{source_path.stem}.md").write_text("# md", encoding="utf-8")


def _use(monkeypatch: pytest.MonkeyPatch, parser: _FakeParser) -> None:
    monkeypatch.setattr(svc_mod, "get_parser", lambda _name: parser)


def _make_pdf(path: Path, pages: int) -> Path:
    """Build a real tiny PDF with PyMuPDF so page counting runs for real."""
    doc = pymupdf.open()
    try:
        for index in range(pages):
            page = doc.new_page()
            page.insert_text((72, 72), f"Page {index + 1}")
        doc.save(str(path))
    finally:
        doc.close()
    return path


def _md(tmp_path: Path, data: bytes = b"# input") -> Path:
    path = tmp_path / "notes.md"
    path.write_bytes(data)
    return path


@pytest.mark.parametrize("invoke", ["parse", "_parse"])
def test_slow_parser_exceeds_deadline_and_cache_workdir_cleaned(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    invoke: str,
) -> None:
    parser = _FakeParser(sleep_seconds=0.8)
    _use(monkeypatch, parser)
    monkeypatch.setenv("PLATFORM_PARSE_DEADLINE_SECONDS", "0.1")
    cache_root = tmp_path / "cache"
    reserved: list[Path] = []
    original_reserve = cache.reserve

    def _reserve(*args, **kwargs):
        workdir = original_reserve(*args, **kwargs)
        reserved.append(workdir)
        return workdir

    monkeypatch.setattr(svc_mod.cache, "reserve", _reserve)
    service = ParseService(cache_root=cache_root)
    source = _md(tmp_path)

    started = time.monotonic()
    with pytest.raises(ParserError, match="deadline"):
        getattr(service, invoke)(source, engine="fake")
    elapsed = time.monotonic() - started

    assert elapsed < 0.6
    assert reserved
    assert not reserved[0].exists()
    assert any(cache_root.rglob(".*.failed-*"))


def test_input_over_parse_cap_refused_before_engine_runs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    parser = _FakeParser()
    _use(monkeypatch, parser)
    monkeypatch.setenv("PLATFORM_PARSE_MAX_INPUT_BYTES", "8")
    service = ParseService(cache_root=tmp_path / "cache")
    source = _md(tmp_path, b"123456789")

    with pytest.raises(ParserError, match="input limit"):
        service.parse(source, engine="fake")

    assert parser.calls == []


def test_pdf_over_page_ceiling_refused_before_engine_runs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    parser = _FakeParser()
    _use(monkeypatch, parser)
    monkeypatch.setenv("PLATFORM_PARSE_MAX_PAGES", "2")
    service = ParseService(cache_root=tmp_path / "cache")
    pdf = _make_pdf(tmp_path / "book.pdf", pages=3)

    with pytest.raises(ParserError, match="page limit"):
        service.parse(pdf, engine="fake")

    assert parser.calls == []


def test_parse_under_caps_still_succeeds(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    parser = _FakeParser()
    _use(monkeypatch, parser)
    monkeypatch.setenv("PLATFORM_PARSE_DEADLINE_SECONDS", "5")
    monkeypatch.setenv("PLATFORM_PARSE_MAX_INPUT_BYTES", str(1024 * 1024))
    monkeypatch.setenv("PLATFORM_PARSE_MAX_PAGES", "10")
    service = ParseService(cache_root=tmp_path / "cache")
    pdf = _make_pdf(tmp_path / "small.pdf", pages=2)

    result = service.parse(pdf, engine="fake")

    assert result.markdown == "# md"
    assert len(parser.calls) == 1


def test_configured_lower_max_pages_still_wins_over_hard_ceiling(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    parser = _FakeParser(config=SimpleNamespace(max_pages=1))
    _use(monkeypatch, parser)
    monkeypatch.setenv("PLATFORM_PARSE_MAX_PAGES", "2")
    service = ParseService(cache_root=tmp_path / "cache")
    pdf = _make_pdf(tmp_path / "long.pdf", pages=3)

    result = service.parse(pdf, engine="fake")

    assert result.markdown == "# md"
    assert len(parser.calls) == 1


def _patch_extractor_success(monkeypatch: pytest.MonkeyPatch, paper_dir: Path) -> None:
    monkeypatch.setattr(
        question_extractor,
        "load_parsed_paper",
        lambda _dir: ("# Exam", None, paper_dir),
    )
    monkeypatch.setattr(
        question_extractor,
        "get_llm_config",
        lambda: SimpleNamespace(api_key="test", base_url="http://localhost", model="test"),
    )
    monkeypatch.setattr(
        question_extractor,
        "extract_questions_with_llm",
        lambda **_kwargs: [{"question_text": "Q1", "question_type": "written"}],
    )


def _non_admin_caller() -> SimpleNamespace:
    return SimpleNamespace(is_admin=False)


def test_extract_questions_refuses_unlisted_dir_for_non_admin(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    allowed = tmp_path / "allowed"
    allowed.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "exam.md").write_text("# Secret", encoding="utf-8")
    monkeypatch.setenv("MYTUTOROS_LINKED_FOLDER_ROOTS", str(allowed))
    monkeypatch.setattr(
        "mytutoros.multi_user.context.get_current_user_or_none",
        _non_admin_caller,
    )
    loaded: list[Path] = []
    monkeypatch.setattr(
        question_extractor,
        "load_parsed_paper",
        lambda paper_dir: loaded.append(Path(paper_dir)) or ("", None, outside),
    )

    result = question_extractor.extract_questions_from_paper(str(outside))

    assert result is False
    assert loaded == []


def test_extract_questions_accepts_allowed_dir_for_non_admin(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    allowed = tmp_path / "allowed"
    allowed.mkdir()
    (allowed / "exam.md").write_text("# Exam", encoding="utf-8")
    output_dir = tmp_path / "out"
    monkeypatch.setenv("MYTUTOROS_LINKED_FOLDER_ROOTS", str(allowed))
    monkeypatch.setattr(
        "mytutoros.multi_user.context.get_current_user_or_none",
        _non_admin_caller,
    )
    _patch_extractor_success(monkeypatch, allowed)

    result = question_extractor.extract_questions_from_paper(str(allowed), str(output_dir))

    assert result is True
    assert any(output_dir.glob("*_questions.json"))


def test_extract_questions_allows_unlisted_for_auth_off_local_caller(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    paper = tmp_path / "local-paper"
    paper.mkdir()
    (paper / "exam.md").write_text("# Exam", encoding="utf-8")
    monkeypatch.delenv("MYTUTOROS_LINKED_FOLDER_ROOTS", raising=False)
    monkeypatch.setattr(
        "mytutoros.multi_user.context.get_current_user_or_none",
        lambda: None,
    )
    _patch_extractor_success(monkeypatch, paper)

    result = question_extractor.extract_questions_from_paper(str(paper), str(tmp_path / "out"))

    assert result is True
