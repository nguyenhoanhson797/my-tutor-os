from uuid import UUID

from mytutoros.platform.catalog.service import search as catalog_search
from mytutoros.platform.courses.service import get_reader_release, list_accessible_courses
from mytutoros.platform.errors import PlatformError

MAX_QUERY = 200
PAGE = 100


def _outline(release):
    return release.model_dump(mode="json") if hasattr(release, "model_dump") else release


def search(session, actor, query, limit=10):
    """Courses and lessons the caller is enrolled in or shared, plus approved catalog listings.

    Drafts are never included. Owners see their own drafts in their course list.
    """
    text = (query or "").strip()
    if not text or len(text) > MAX_QUERY or not 1 <= limit <= PAGE:
        raise PlatformError("validation_error")
    needle = text.casefold()
    readable = list_accessible_courses(session, actor, limit=PAGE)["items"]
    courses = [
        {"id": course["id"], "title": course["title"]}
        for course in readable
        if needle in course["title"].casefold()
    ]
    lessons = []
    for course in readable:
        if not course["release_id"]:
            continue
        try:
            outline = _outline(get_reader_release(session, actor, UUID(course["release_id"])))
        except PlatformError as error:
            if error.code in {"not_found", "forbidden"}:
                continue
            raise
        for module in outline["modules"]:
            for lesson in module["lessons"]:
                if needle in lesson["title"].casefold():
                    lessons.append(
                        {
                            "lesson_id": str(lesson["id"]),
                            "title": lesson["title"],
                            "module_title": module["title"],
                            "course_id": course["id"],
                            "course_title": course["title"],
                        }
                    )
    catalog = catalog_search(session, actor, query=text, limit=limit)["items"]
    return {
        "courses": courses[:limit],
        "lessons": lessons[:limit],
        "catalog": catalog,
    }
