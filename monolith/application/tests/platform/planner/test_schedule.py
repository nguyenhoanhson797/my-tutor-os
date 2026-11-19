from datetime import date

from mytutoros.platform.planner.schedule import build_schedule


def test_capacity_prerequisites_and_missing_dependencies():
    lessons = [
        {"id": "b", "title": "B", "estimated_minutes": 20, "prerequisites": ["a"]},
        {"id": "a", "title": "A", "estimated_minutes": 40},
        {"id": "c", "title": "C", "prerequisites": ["external"]},
    ]
    availability = [{"date": "2026-11-01", "minutes": 30}, {"date": "2026-11-02", "minutes": 30}]
    result = build_schedule(lessons, availability, set(), date(2026, 11, 2))
    assert sum(x["minutes"] for x in result["items"] if x["date"] == "2026-11-01") <= 30
    assert [x["lesson_id"] for x in result["items"]] == ["a", "a", "b"]
    assert result["unscheduled"][0]["lesson_id"] == "c"
    assert result == build_schedule(lessons, availability, set(), date(2026, 11, 2))


def test_completed_history_not_rescheduled_and_deadline_respected():
    result = build_schedule(
        [{"id": "a"}, {"id": "b", "prerequisites": ["a"]}],
        [{"date": "2026-11-03", "minutes": 90}],
        {"a"},
        date(2026, 11, 2),
    )
    assert result["items"] == []
    assert [x["lesson_id"] for x in result["unscheduled"]] == ["b"]
