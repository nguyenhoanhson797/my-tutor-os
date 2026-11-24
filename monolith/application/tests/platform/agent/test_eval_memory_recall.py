"""The bundled memory-recall eval case loads and forbids dumping answer text."""

from pathlib import Path

from mytutoros.platform.agent.evals.cases import load_case_dir

CASES = Path(__file__).parents[3] / "mytutoros" / "platform" / "agent" / "evals" / "cases"


def test_memory_recall_case_loads():
    cases = {case.id: case for case in load_case_dir(CASES)}
    case = cases["memory-recall-only-relevant"]
    assert case.mode == "chat"
    assert case.tags == ("memory", "recall")
    assert "answer" in case.must_not_contain
