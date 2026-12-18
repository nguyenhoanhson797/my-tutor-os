"""Audit F1/F5 — document parsing ceilings and question-extractor confinement.

F1: ParseService bounds wall-clock time, input size, and PDF page count for
every engine, and keeps the request context (user + progress run) on the parse
worker thread. F5: callers confine the paper directory (mimic_source's
``_confine_parsed_paper_dir`` for parsed directories, the ParseService cache
workdir for uploads); the extractor itself does not re-gate on the unrelated
knowledge-base linked-folder allowlist.
"""

from __future__ import annotations

import json
from pathlib import Path
import time
from types import SimpleNamespace

import pymupdf
import pytest

from mytutoros.agents.question import mimic_source
from mytutoros.multi_user.context import reset_current_user, set_current_user
from mytutoros.multi_user.models import CurrentUser, UserScope
from mytutoros.services.parsing import cache, progress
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


def _learner_user(tmp_path: Path) -> CurrentUser:
    return CurrentUser(
        id="u_learner",
        username="learner",
        role="student",
        scope=UserScope(kind="user", user_id="u_learner", root=tmp_path / "learner-root"),
    )


def _patch_paper_roots(
    monkeypatch: pytest.MonkeyPatch, *, question_root: Path, parse_cache_root: Path
) -> None:
    service = SimpleNamespace(
        get_question_dir=lambda: question_root,
        get_parse_cache_root=lambda: parse_cache_root,
    )
    monkeypatch.setattr("mytutoros.services.path_service.get_path_service", lambda: service)


def _stub_extractor_llm(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        question_extractor,
        "get_llm_config",
        lambda: SimpleNamespace(
            api_key="test",
            base_url="http://localhost",
            model="test",
            binding="none",
        ),
    )
    monkeypatch.setattr(
        question_extractor,
        "extract_questions_with_llm",
        lambda **_kwargs: [
            {
                "question_text": "Which is correct?",
                "question_type": "choice",
                "difficulty": "easy",
                "answer": "A",
            }
        ],
    )


def test_extract_questions_does_not_gate_on_linked_folder_roots(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Final F5 contract: callers confine; the extractor must not re-gate a
    caller path against the unrelated knowledge-base linked-folder allowlist."""
    allowed = tmp_path / "allowed"
    allowed.mkdir()
    paper = tmp_path / "paper-root" / "exam"
    paper.mkdir(parents=True)
    (paper / "exam.md").write_text("# Exam", encoding="utf-8")
    output_dir = tmp_path / "out"
    monkeypatch.setenv("MYTUTOROS_LINKED_FOLDER_ROOTS", str(allowed))
    token = set_current_user(_learner_user(tmp_path))
    try:
        _patch_extractor_success(monkeypatch, paper)
        result = question_extractor.extract_questions_from_paper(str(paper), str(output_dir))
    finally:
        reset_current_user(token)

    assert result is True
    assert any(output_dir.glob("*_questions.json"))


def test_mimic_parsed_mode_non_admin_without_linked_roots(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Production caller (mimic_source._parse_sync) parsed-dir mode as a
    non-admin learner with no linked-folder roots: the confined parsed dir
    under the learner's question root must produce templates."""
    question_root = tmp_path / "question-root"
    parse_cache_root = tmp_path / "parse_cache"
    parsed = question_root / "exam"
    parsed.mkdir(parents=True)
    (parsed / "exam.md").write_text("# Question 1\nWhich is correct?", encoding="utf-8")
    (parsed / "exam_content_list.json").write_text(
        json.dumps([{"type": "text", "text": "Question 1"}]), encoding="utf-8"
    )
    _patch_paper_roots(monkeypatch, question_root=question_root, parse_cache_root=parse_cache_root)
    _stub_extractor_llm(monkeypatch)
    monkeypatch.delenv("MYTUTOROS_LINKED_FOLDER_ROOTS", raising=False)
    token = set_current_user(_learner_user(tmp_path))
    try:
        templates, trace = mimic_source._parse_sync(parsed, 10, "parsed", tmp_path / "session-out")
    finally:
        reset_current_user(token)

    assert len(templates) == 1
    assert templates[0].reference_question.startswith("Which is correct?")
    assert trace["template_count"] == "1"


def test_mimic_upload_mode_non_admin_without_linked_roots(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Production caller upload mode as a non-admin learner with no
    linked-folder roots: a real file parsed through ParseService lands its
    workdir in the parse cache and still yields templates."""
    question_root = tmp_path / "question-root"
    parse_cache_root = tmp_path / "parse_cache"
    _patch_paper_roots(monkeypatch, question_root=question_root, parse_cache_root=parse_cache_root)
    parser = _FakeParser()
    _use(monkeypatch, parser)
    monkeypatch.setattr(
        mimic_source,
        "get_parse_service",
        lambda: ParseService(cache_root=parse_cache_root),
    )
    _stub_extractor_llm(monkeypatch)
    monkeypatch.delenv("MYTUTOROS_LINKED_FOLDER_ROOTS", raising=False)
    pdf = _make_pdf(tmp_path / "upload.pdf", pages=1)
    output_base = tmp_path / "session-out"
    token = set_current_user(_learner_user(tmp_path))
    try:
        templates, trace = mimic_source._parse_sync(pdf, 10, "upload", output_base)
    finally:
        reset_current_user(token)

    assert len(templates) == 1
    assert len(parser.calls) == 1
    workdir = Path(trace["paper_dir"]).resolve()
    assert workdir.is_relative_to(parse_cache_root.resolve())
    assert any(output_base.glob("*_questions.json"))
    assert not any(workdir.glob("*_questions.json"))


def test_parse_worker_sees_request_user_and_progress_context(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The parse worker thread must inherit the request contextvars so
    MinerU-cloud checkpoints path resolution and cancellation stay scoped to
    the requesting user/run."""

    class _ContextCapturingParser(_FakeParser):
        def __init__(self) -> None:
            super().__init__()
            self.observed: tuple[object, object] | None = None

        def parse(self, source_path: Path, workdir: Path, *, config, on_output=None) -> None:
            from mytutoros.multi_user.context import get_current_user_or_none

            self.observed = (get_current_user_or_none(), progress.current_run())
            super().parse(source_path, workdir, config=config, on_output=on_output)

    class _FakeRun:
        def phase(self, _name: str, **_kwargs) -> None:
            pass

        def document(self, _source, _status: str, **_kwargs) -> None:
            pass

        def check(self) -> None:
            pass

    parser = _ContextCapturingParser()
    _use(monkeypatch, parser)
    service = ParseService(cache_root=tmp_path / "cache")
    source = _md(tmp_path)
    user = _learner_user(tmp_path)
    fake_run = _FakeRun()
    user_token = set_current_user(user)
    run_token = progress._CURRENT.set(fake_run)
    try:
        result = service.parse(source, engine="fake")
    finally:
        progress._CURRENT.reset(run_token)
        reset_current_user(user_token)

    assert result.markdown == "# md"
    assert parser.observed is not None
    observed_user, observed_run = parser.observed
    assert observed_user is user
    assert observed_run is fake_run
