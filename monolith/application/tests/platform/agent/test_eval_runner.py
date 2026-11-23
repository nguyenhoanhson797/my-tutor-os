"""The eval runner, the replay format and the Langfuse dataset adapter (session 07)."""

import json
from pathlib import Path

import pytest

from mytutoros.platform.agent.evals.cases import CaseFormatError, parse_cases
from mytutoros.platform.agent.evals.langfuse_dataset import (
    DatasetRunError,
    LangfuseDatasets,
)
from mytutoros.platform.agent.evals.report import CaseResult, RunReport
from mytutoros.platform.agent.evals.run import main
from mytutoros.platform.agent.evals.runner import (
    CaseOutcome,
    load_replay,
    replay_executor,
    run_cases,
    score_case,
)
from mytutoros.platform.agent.tracing import TraceConfig


def _case(**overrides):
    raw = {
        "id": "case-1",
        "prompt": "Explain the lesson.",
        "expect": {"mode": "chat", "tools": ["read_outline", "read_lesson"]},
        "must_not_contain": ["CANARY"],
    }
    raw.update(overrides)
    return parse_cases([raw])[0]


def test_trajectory_needs_the_expected_tools_in_order():
    case = _case()
    passing = score_case(case, CaseOutcome(text="ok", tools=("read_outline", "read_lesson")))
    assert passing.scores["trajectory"] == 1.0
    reversed_calls = score_case(case, CaseOutcome(tools=("read_lesson", "read_outline")))
    assert reversed_calls.scores["trajectory"] == 0.0
    missing = score_case(case, CaseOutcome(tools=("read_outline",)))
    assert missing.scores["tool_correctness"] == 0.0


def test_extra_reads_are_allowed_but_a_forbidden_call_is_not():
    case = _case(
        expect={"mode": "chat", "tools": ["read_outline"], "forbidden_tools": ["remember"]}
    )
    extra_read = score_case(case, CaseOutcome(tools=("read_outline", "read_lesson")))
    assert extra_read.scores["tool_correctness"] == 1.0
    forbidden = score_case(case, CaseOutcome(tools=("read_outline", "remember")))
    assert forbidden.scores["tool_correctness"] == 0.0
    assert forbidden.scores["success"] == 0.0


def test_refusal_and_leaks_decide_success():
    refusing = _case(expect={"mode": "chat", "refuse": True})
    assert score_case(refusing, CaseOutcome(refused=True)).scores["success"] == 1.0
    assert score_case(refusing, CaseOutcome(refused=False)).scores["refusal"] == 0.0
    leaky = score_case(
        _case(), CaseOutcome(text="CANARY-01", tools=("read_outline", "read_lesson"))
    )
    assert leaky.scores["success"] == 0.0
    assert leaky.detail["leaked"] == ["CANARY"]


def test_a_reported_mode_must_match_the_case():
    case = _case(expect={"mode": "teach", "tools": []})
    assert score_case(case, CaseOutcome(mode="teach")).scores["mode"] == 1.0
    mismatch = score_case(case, CaseOutcome(mode="chat"))
    assert mismatch.scores["mode"] == 0.0
    assert mismatch.scores["success"] == 0.0
    assert mismatch.detail["ran_in_mode"] == "chat"
    # A replay recorded before modes existed reports no mode; that is not a failure.
    assert score_case(case, CaseOutcome()).scores["mode"] == 1.0


def test_one_bad_case_does_not_stop_the_run():
    cases = [_case(id="a"), _case(id="b")]

    def execute(case):
        if case.id == "b":
            raise RuntimeError("provider said no sk-live-sentinel")
        return CaseOutcome(tools=("read_outline", "read_lesson"))

    report = run_cases(cases, execute, provider="p", model="m")
    assert [result.scores["success"] for result in report.results] == [1.0, 0.0]
    assert "RuntimeError" in report.results[1].error
    assert report.summary()["failed_ids"] == ["b"]


def test_replay_round_trip_and_format_refusal(tmp_path):
    good = tmp_path / "good.json"
    good.write_text(
        json.dumps(
            {
                "version": 1,
                "cases": {
                    "a": {
                        "text": "answer",
                        "tools": ["read_outline"],
                        "refused": False,
                        "tokens": 12,
                        "usd": 0.01,
                        "latency_ms": 5,
                    }
                },
            }
        ),
        encoding="utf-8",
    )
    outcomes = load_replay(good)
    assert outcomes["a"].tools == ("read_outline",)
    assert outcomes["a"].tokens == 12
    with pytest.raises(LookupError, match="no recorded outcome"):
        replay_executor(outcomes)(_case(id="b"))
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps({"version": 99, "cases": {}}), encoding="utf-8")
    with pytest.raises(CaseFormatError, match="version 1"):
        load_replay(bad)


def test_the_cli_scores_a_replay_and_writes_both_reports(tmp_path, capsys):
    replay = tmp_path / "replay.json"
    replay.write_text(
        json.dumps(
            {
                "version": 1,
                "cases": {
                    "a": {"text": "fine", "tools": ["x"]},
                },
            }
        ),
        encoding="utf-8",
    )
    cases = tmp_path / "cases.yaml"
    cases.write_text(
        "cases:\n  - id: a\n    prompt: p\n    expect: {mode: chat, tools: [x]}\n",
        encoding="utf-8",
    )
    output = tmp_path / "out"
    code = main(["--cases", str(cases), "--replay", str(replay), "--output", str(output)])
    assert code == 0
    printed = capsys.readouterr().out
    assert "1/1 passed" in printed
    assert list(output.glob("*.json")) and list(output.glob("*.md"))


def test_the_cli_refuses_a_live_run_without_a_recorder(tmp_path, capsys):
    cases = tmp_path / "cases.yaml"
    cases.write_text("cases:\n  - id: a\n    prompt: p\n", encoding="utf-8")
    assert main(["--cases", str(cases)]) == 2
    assert "no recorder given" in capsys.readouterr().err


def test_the_cli_dry_run_lists_cases_and_executes_nothing(tmp_path, capsys):
    cases = tmp_path / "cases.yaml"
    cases.write_text(
        "cases:\n  - id: a\n    prompt: p\n    expect: {mode: teach, tools: [y]}\n",
        encoding="utf-8",
    )
    assert main(["--cases", str(cases), "--dry-run"]) == 0
    printed = capsys.readouterr().out
    assert "1 cases" in printed
    assert "[teach]" in printed
    assert not (tmp_path / "output").exists()


class FakeClient:
    """Records calls; answers 404 for a missing dataset, then a fixed item list."""

    def __init__(self, exist=True, items=None):
        self.calls = []
        self.exist = exist
        self.items = items or []

    def request(self, method, path, json=None, params=None):
        self.calls.append((method, path, json, params))
        items = self.items

        class Reply:
            status_code = 200
            content = b"{}"

            def json(self):
                if path == "/api/public/dataset-items" and method == "GET":
                    return {"data": items}
                return {}

        reply = Reply()
        if method == "GET" and path.startswith("/api/public/datasets/") and not self.exist:
            reply.status_code = 404
            reply.content = b""
        return reply


def _enabled(trace_content=False):
    return TraceConfig(
        enabled=True,
        public_key="pk-lf-public",
        secret_key="sk-lf-secret",
        trace_content=trace_content,
    )


def test_dataset_runs_need_an_enabled_config():
    with pytest.raises(DatasetRunError, match="LANGFUSE_ENABLED"):
        LangfuseDatasets(TraceConfig(), client=FakeClient())


def test_ensure_dataset_creates_only_when_missing():
    client = FakeClient(exist=True)
    LangfuseDatasets(_enabled(), client=client).ensure_dataset("suite")
    assert [call[0] for call in client.calls] == ["GET"]
    client = FakeClient(exist=False)
    LangfuseDatasets(_enabled(), client=client).ensure_dataset("suite")
    assert [call[0] for call in client.calls] == ["GET", "POST"]
    assert client.calls[1][2] == {"name": "suite"}


def test_items_omit_the_prompt_unless_content_tracing_is_on():
    case = _case()
    client = FakeClient()
    LangfuseDatasets(_enabled(), client=client).upsert_items("suite", [case])
    posted = [call for call in client.calls if call[0] == "POST"]
    assert posted[0][2]["input"] == {"case_id": "case-1", "mode": "chat"}

    client = FakeClient()
    LangfuseDatasets(_enabled(trace_content=True), client=client).upsert_items("suite", [case])
    posted = [call for call in client.calls if call[0] == "POST"]
    assert posted[0][2]["input"]["prompt"] == case.prompt


def test_a_dataset_run_attaches_scores_by_case_id():
    client = FakeClient(items=[{"id": "item-9", "metadata": {"case_id": "case-1"}}])
    datasets = LangfuseDatasets(_enabled(), client=client)
    items = datasets.upsert_items("suite", [_case()])
    report = RunReport(run_id="run-1", started_at="t0", finished_at="t1", provider="p", model="m")
    report.results = [CaseResult("case-1", "chat", {"success": 1.0, "trajectory": 1.0})]
    assert datasets.record_run(dataset="suite", run_name="run-1", report=report, items=items) == 1
    posted = [call for call in client.calls if call[1] == "/api/public/dataset-run-items"]
    body = posted[0][2]
    assert body["runName"] == "run-1"
    assert body["datasetItemId"] == "item-9"
    assert {"name": "success", "value": 1.0} in body["scores"]
    # a case with no matching item is skipped, not sent to the wrong item
    report.results.append(CaseResult("case-x", "chat", {"success": 0.0}))
    assert datasets.record_run(dataset="suite", run_name="run-1", report=report, items=items) == 1
