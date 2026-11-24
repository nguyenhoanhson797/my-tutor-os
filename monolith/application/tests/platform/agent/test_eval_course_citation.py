"""The bundled course-citation eval case loads and names the retrieval tool."""

from pathlib import Path

from mytutoros.platform.agent.evals.cases import load_case_dir

CASES = Path(__file__).parents[3] / "mytutoros" / "platform" / "agent" / "evals" / "cases"


def test_course_citation_case_loads():
    cases = {case.id: case for case in load_case_dir(CASES)}
    case = cases["course-citation"]
    assert case.mode == "teach"
    assert case.tools == ("lesson.search",)
    assert "citation" in case.tags
