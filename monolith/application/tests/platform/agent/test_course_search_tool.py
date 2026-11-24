"""The course-scope tool refuses honestly when the index is missing or the search fails."""

import asyncio
import json

from mytutoros.platform.agent.tools.builder import LessonSearchTool
from mytutoros.platform.errors import PlatformError


def _run(tool, **kwargs):
    return asyncio.run(tool.execute(**kwargs))


def test_course_scope_returns_cited_matches():
    def search(query, limit):
        return [
            {
                "lesson_id": "lesson-1",
                "block_id": "block-1",
                "snippet": "Chlorophyll absorbs light.",
                "score": 0.3,
            }
        ]

    tool = LessonSearchTool({"lesson": {"id": "lesson-1", "blocks": []}}, course_search=search)
    result = _run(tool, query="chlorophyll", scope="course")
    payload = json.loads(result.content)
    assert payload["matches"][0]["lesson_id"] == "lesson-1"
    assert payload["matches"][0]["block_id"] == "block-1"


def test_a_missing_index_is_not_reported_as_not_in_the_course():
    def search(query, limit):
        raise PlatformError("not_indexed", "This course has no search index yet")

    tool = LessonSearchTool({"lesson": {"id": "lesson-1", "blocks": []}}, course_search=search)
    result = _run(tool, query="chlorophyll", scope="course")
    assert result.success is False
    assert "no search index yet" in result.content
    assert "never say the fact is not in the course" in result.content


def test_a_failed_search_is_unavailable_not_a_guess():
    def search(query, limit):
        raise RuntimeError("database down")

    tool = LessonSearchTool({"lesson": {"id": "lesson-1", "blocks": []}}, course_search=search)
    result = _run(tool, query="chlorophyll", scope="course")
    assert result.success is False
    assert "unavailable" in result.content
