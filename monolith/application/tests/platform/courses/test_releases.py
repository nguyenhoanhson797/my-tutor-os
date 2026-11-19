from uuid import uuid4

import pytest


def outline():
    return {
        "title": "HTTP",
        "description": "Basics",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Start",
                "position": 0,
                "lessons": [
                    {
                        "id": str(uuid4()),
                        "title": "Request",
                        "position": 0,
                        "blocks": [
                            {
                                "id": str(uuid4()),
                                "type": "quiz.true_false",
                                "schemaVersion": 1,
                                "data": {
                                    "prompt": "HTTP?",
                                    "answer": {"value": True},
                                    "explanation": "key",
                                },
                            }
                        ],
                    }
                ],
            }
        ],
    }


def test_release_snapshot_separates_protected_keys_and_hash_is_stable():
    from mytutoros.platform.courses.service import build_release_snapshot

    value = outline()
    snapshot, answers, digest = build_release_snapshot(value)
    assert "answer" not in snapshot["modules"][0]["lessons"][0]["blocks"][0]["data"]
    assert list(answers.values())[0]["answer"] == {"value": True}
    assert build_release_snapshot(value)[2] == digest
    value["title"] = "Changed"
    assert snapshot["title"] == "HTTP"
    assert build_release_snapshot(value)[2] != digest


def test_revision_header_is_strict_and_stale_revision_rejected():
    from mytutoros.platform.courses.service import check_revision, parse_revision
    from mytutoros.platform.errors import PlatformError

    assert parse_revision('"4"') == 4
    with pytest.raises(PlatformError) as error:
        check_revision(4, 3)
    assert error.value.code == "revision_conflict"
    for invalid in [None, "*", "4", '"0"', 'W/"4"']:
        with pytest.raises(PlatformError):
            parse_revision(invalid)


def test_duplicate_stable_ids_or_positions_rejected():
    from mytutoros.platform.courses.schemas import CourseInput

    value = outline()
    value["modules"].append(value["modules"][0])
    with pytest.raises(ValueError):
        CourseInput.model_validate(value)


def test_import_license_policy_blocks_edits_and_publication():
    from mytutoros.platform.courses.service import check_license_policy
    from mytutoros.platform.errors import PlatformError

    for action in ("course.edit", "course.publish"):
        with pytest.raises(PlatformError):
            check_license_policy(
                {"imported": True, "license": {"allow_edit": False, "allow_remix": False}}, action
            )


def test_course_router_exposes_product_endpoints_only():
    from mytutoros.platform.courses.router import register
    from mytutoros.platform.registry import PlatformRegistry

    registry = PlatformRegistry()
    register(registry)
    assert {"course", "release"} <= registry.resource_resolvers.keys()
    assert ("POST", "/courses/{course_id}/publish") in registry.routes
    assert not any("grading" in path for _, path in registry.routes)
    assert "release" in registry.asset_usage_verifiers


def test_reader_hash_is_not_an_answer_fingerprint():
    from mytutoros.platform.courses.service import build_release_snapshot

    value = outline()
    before = build_release_snapshot(value)[2]
    value["modules"][0]["lessons"][0]["blocks"][0]["data"]["answer"]["value"] = False
    assert build_release_snapshot(value)[2] == before
