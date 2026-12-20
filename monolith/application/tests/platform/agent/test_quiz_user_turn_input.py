"""The quiz card's structured submission (``inputs.user_turn``) is accepted and bounded.

The web card posts ``{type: "quiz_answers", quiz_id, answers}`` alongside the plain-text
summary in ``message``. ``TaskInputs`` used to forbid the field, so the route answered 422
before any task row existed. These tests pin the wire shape, its bounds, the pass-through to
the model prompt, and the route that stores it.
"""

import json
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent import policy, tasks
from mytutoros.platform.agent import router as agent_router
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.policy import TaskInputs
from mytutoros.platform.dependencies import get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.ratelimit import RateDecision
from tests.platform.agent.test_limits import ORIGIN, _CountingLimiter, _login, _route_app

QUIZ_ID = "quiz-1"
QUIZ_MESSAGE = "1. Carbon dioxide\n2. sunlight"
QUIZ_ANSWERS = {
    "type": "quiz_answers",
    "quiz_id": QUIZ_ID,
    "answers": [
        {"question_id": "qa", "choice_id": "o2"},
        {"question_id": "qb", "text": "sunlight"},
    ],
}


def _payload(user_turn, **extra_inputs):
    return {
        "message": QUIZ_MESSAGE,
        "conversation_id": str(uuid4()),
        **extra_inputs,
        "user_turn": user_turn,
    }


def _errors(user_turn, **extra_inputs):
    with pytest.raises(ValidationError) as caught:
        TaskInputs.model_validate(_payload(user_turn, **extra_inputs))
    return caught.value.errors()


def _without_nones(value):
    if isinstance(value, dict):
        return {key: _without_nones(item) for key, item in value.items() if item is not None}
    if isinstance(value, list):
        return [_without_nones(item) for item in value]
    return value


def test_the_web_quiz_card_payload_validates_and_keeps_its_shape():
    validated = TaskInputs.model_validate(_payload(QUIZ_ANSWERS))
    assert validated.user_turn is not None
    dumped = validated.model_dump(mode="json")
    assert _without_nones(dumped["user_turn"]) == QUIZ_ANSWERS
    # start_task validates and dumps a second time; the nested shape must survive that round trip.
    again = TaskInputs.model_validate(dumped).model_dump(mode="json")
    assert _without_nones(again["user_turn"]) == QUIZ_ANSWERS


def test_the_fill_blank_quiz_submit_payload_from_the_lesson_card_validates():
    payload = {
        "message": "1. don't know",
        "conversation_id": str(uuid4()),
        "user_turn": {
            "type": "quiz_answers",
            "quiz_id": "quiz-1",
            "answers": [{"question_id": "qa", "text": "don't know"}],
        },
    }
    validated = TaskInputs.model_validate(payload)
    assert validated.user_turn is not None
    assert validated.user_turn.type == "quiz_answers"
    assert validated.user_turn.quiz_id == "quiz-1"
    assert validated.user_turn.answers[0].question_id == "qa"
    assert validated.user_turn.answers[0].text == "don't know"


def test_the_answer_cap_matches_the_loop_and_eight_answers_are_accepted():
    assert policy.MAX_QUIZ_ANSWERS == agent_loop.MAX_QUIZ_ANSWERS == 8
    answers = [{"question_id": f"q{index}", "text": "x"} for index in range(8)]
    validated = TaskInputs.model_validate(
        _payload({"type": "quiz_answers", "quiz_id": QUIZ_ID, "answers": answers})
    )
    assert len(validated.user_turn.answers) == 8


def test_more_than_eight_answers_is_rejected():
    answers = [{"question_id": f"q{index}"} for index in range(9)]
    errors = _errors({"type": "quiz_answers", "quiz_id": QUIZ_ID, "answers": answers})
    assert any(
        error["loc"] == ("user_turn", "answers") and error["type"] == "too_long" for error in errors
    ), errors


@pytest.mark.parametrize(
    "answer",
    [
        pytest.param({"question_id": "qa", "choice_id": "o2"}, id="choice"),
        pytest.param({"question_id": "qb", "text": "sunlight"}, id="text"),
        pytest.param({"question_id": "qc", "choice_id": "o1", "text": "both"}, id="both"),
        pytest.param({"question_id": "qd"}, id="neither-optional"),
    ],
)
def test_each_answer_shape_the_wire_allows_is_accepted(answer):
    validated = TaskInputs.model_validate(
        _payload({"type": "quiz_answers", "quiz_id": QUIZ_ID, "answers": [answer]})
    )
    dumped = validated.model_dump(mode="json")
    assert _without_nones(dumped["user_turn"]["answers"][0]) == answer


@pytest.mark.parametrize(
    ("user_turn", "loc", "error_type"),
    [
        pytest.param(
            {**QUIZ_ANSWERS, "unexpected": True},
            ("user_turn", "unexpected"),
            "extra_forbidden",
            id="extra-key-in-user-turn",
        ),
        pytest.param(
            {
                "type": "quiz_answers",
                "quiz_id": QUIZ_ID,
                "answers": [{"question_id": "qa", "choice_id": "o2", "answer_key": "o2"}],
            },
            ("user_turn", "answers", 0, "answer_key"),
            "extra_forbidden",
            id="extra-key-in-answer",
        ),
        pytest.param(
            {**QUIZ_ANSWERS, "type": "quiz"},
            ("user_turn", "type"),
            "literal_error",
            id="type-not-quiz-answers",
        ),
        pytest.param(
            {"type": "quiz_answers", "answers": [{"question_id": "qa"}]},
            ("user_turn", "quiz_id"),
            "missing",
            id="missing-quiz-id",
        ),
        pytest.param(
            {"type": "quiz_answers", "quiz_id": "", "answers": [{"question_id": "qa"}]},
            ("user_turn", "quiz_id"),
            "string_too_short",
            id="empty-quiz-id",
        ),
        pytest.param(
            {"type": "quiz_answers", "quiz_id": QUIZ_ID},
            ("user_turn", "answers"),
            "missing",
            id="missing-answers",
        ),
        pytest.param(
            {"type": "quiz_answers", "quiz_id": QUIZ_ID, "answers": [{"choice_id": "o2"}]},
            ("user_turn", "answers", 0, "question_id"),
            "missing",
            id="missing-question-id",
        ),
        pytest.param(
            {"type": "quiz_answers", "quiz_id": QUIZ_ID, "answers": [{"question_id": ""}]},
            ("user_turn", "answers", 0, "question_id"),
            "string_too_short",
            id="empty-question-id",
        ),
    ],
)
def test_malformed_quiz_answers_are_rejected(user_turn, loc, error_type):
    errors = _errors(user_turn)
    assert any(error["loc"] == loc and error["type"] == error_type for error in errors), errors


def test_string_bounds_accept_the_wire_shape_at_their_limits():
    user_turn = {
        "type": "quiz_answers",
        "quiz_id": "q" * 128,
        "answers": [
            {
                "question_id": "q" * 128,
                "choice_id": "c" * 128,
                "text": "t" * 2000,
            }
        ],
    }
    validated = TaskInputs.model_validate(_payload(user_turn))
    answer = validated.user_turn.answers[0]
    assert validated.user_turn.quiz_id == "q" * 128
    assert (answer.question_id, answer.choice_id, answer.text) == ("q" * 128, "c" * 128, "t" * 2000)


@pytest.mark.parametrize(
    ("user_turn", "loc"),
    [
        pytest.param(
            {"type": "quiz_answers", "quiz_id": "q" * 129, "answers": [{"question_id": "qa"}]},
            ("user_turn", "quiz_id"),
            id="quiz-id-over-128",
        ),
        pytest.param(
            {"type": "quiz_answers", "quiz_id": QUIZ_ID, "answers": [{"question_id": "q" * 129}]},
            ("user_turn", "answers", 0, "question_id"),
            id="question-id-over-128",
        ),
        pytest.param(
            {
                "type": "quiz_answers",
                "quiz_id": QUIZ_ID,
                "answers": [{"question_id": "qa", "choice_id": "c" * 129}],
            },
            ("user_turn", "answers", 0, "choice_id"),
            id="choice-id-over-128",
        ),
        pytest.param(
            {
                "type": "quiz_answers",
                "quiz_id": QUIZ_ID,
                "answers": [{"question_id": "qa", "text": "t" * 2001}],
            },
            ("user_turn", "answers", 0, "text"),
            id="text-over-2000",
        ),
    ],
)
def test_overlong_strings_are_rejected(user_turn, loc):
    errors = _errors(user_turn)
    assert any(error["loc"] == loc and error["type"] == "string_too_long" for error in errors), (
        errors
    )


def test_validated_inputs_reach_the_model_prompt_as_structured_quiz_answers():
    inputs = TaskInputs.model_validate(
        {
            "message": QUIZ_MESSAGE,
            "conversation_id": str(uuid4()),
            "user_turn": QUIZ_ANSWERS,
        }
    ).model_dump(mode="json")
    dumped = TaskInputs.model_validate(inputs).model_dump(mode="json")
    text = agent_loop._user_message("home_chat", dumped, {})
    assert text.startswith(f"{QUIZ_MESSAGE}\n\nThe learner submitted the quiz card")
    payload = text.split("<quiz_answers>\n", 1)[1].split("\n</quiz_answers>", 1)[0]
    assert json.loads(payload) == QUIZ_ANSWERS
    assert '"choice_id": null' not in text
    assert '"text": null' not in text


def test_an_unanswered_question_reaches_the_prompt_with_only_its_id():
    user_turn = {
        "type": "quiz_answers",
        "quiz_id": QUIZ_ID,
        "answers": [{"question_id": "qa"}],
    }
    dumped = TaskInputs.model_validate(_payload(user_turn)).model_dump(mode="json")
    text = agent_loop._user_message("home_chat", dumped, {})
    payload = text.split("<quiz_answers>\n", 1)[1].split("\n</quiz_answers>", 1)[0]
    assert json.loads(payload) == user_turn
    assert '"choice_id"' not in payload
    assert '"text"' not in payload


def test_existing_payloads_without_user_turn_still_validate_and_keep_the_plain_message():
    inputs = TaskInputs.model_validate({"message": "Hi", "conversation_id": str(uuid4())})
    assert inputs.user_turn is None
    dumped = inputs.model_dump(mode="json")
    assert dumped.get("user_turn") is None
    assert agent_loop._user_message("home_chat", dumped, {}) == "Hi"


def test_task_inputs_still_forbids_unknown_top_level_keys():
    with pytest.raises(ValidationError) as caught:
        TaskInputs.model_validate(_payload(QUIZ_ANSWERS, unexpected=True))
    assert any(
        error["loc"] == ("unexpected",) and error["type"] == "extra_forbidden"
        for error in caught.value.errors()
    )


class _ReadyGateway:
    policy = SimpleNamespace(require_available=lambda: None)


class _AllowLimiter:
    def hit(self, key, limit, window_seconds):
        return RateDecision(allowed=True)

    def count_failure(self, name, window_seconds):
        return 0

    def lock_remaining(self, name):
        return 0

    def start_lock(self, name, seconds):
        pass

    def clear(self, *names):
        pass


def _stubbed_route_app(monkeypatch):
    captured = []

    def fake_start_task(session, actor, task_type, inputs, idempotency_key, gateway):
        captured.append(
            {"task_type": task_type, "inputs": inputs, "idempotency_key": idempotency_key}
        )
        return {"id": str(uuid4()), "task_type": task_type, "state": "queued"}

    monkeypatch.setattr(tasks, "start_task", fake_start_task)
    app = FastAPI()
    app.state.agent_gateway = _ReadyGateway()
    app.state.rate_limiter = _AllowLimiter()

    async def invalid(request, exc):
        return JSONResponse(status_code=422, content={"code": "validation_error"})

    async def platform_error(request, exc):
        return JSONResponse(
            status_code=exc.status_code,
            content={"code": exc.code, "message": exc.message},
        )

    app.add_exception_handler(RequestValidationError, invalid)
    app.add_exception_handler(PlatformError, platform_error)
    app.include_router(agent_router.router, prefix="/api/v1")
    app.dependency_overrides[get_session] = lambda: None
    app.dependency_overrides[require_verified_actor] = lambda: SimpleNamespace(user_id=uuid4())
    return app, captured


def test_the_tasks_route_accepts_the_quiz_card_submit_body(monkeypatch):
    app, captured = _stubbed_route_app(monkeypatch)
    conversation = str(uuid4())
    user_turn = {
        "type": "quiz_answers",
        "quiz_id": QUIZ_ID,
        "answers": [{"question_id": "qa", "text": "don't know"}],
    }
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/agent/tasks",
            json={
                "task_type": "home_chat",
                "inputs": {
                    "message": "1. don't know",
                    "conversation_id": conversation,
                    "user_turn": user_turn,
                },
            },
            headers={**ORIGIN, "Idempotency-Key": f"quiz-{uuid4()}"},
        )
    assert response.status_code == 202, response.text
    assert response.json()["task_type"] == "home_chat"
    assert len(captured) == 1
    sent = captured[0]["inputs"]
    assert sent["message"] == "1. don't know"
    assert sent["conversation_id"] == conversation
    assert _without_nones(sent["user_turn"]) == user_turn


def test_the_tasks_route_still_accepts_a_plain_home_chat_body(monkeypatch):
    app, captured = _stubbed_route_app(monkeypatch)
    conversation = str(uuid4())
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/agent/tasks",
            json={
                "task_type": "home_chat",
                "inputs": {"message": "Hi", "conversation_id": conversation},
            },
            headers={**ORIGIN, "Idempotency-Key": f"plain-{uuid4()}"},
        )
    assert response.status_code == 202, response.text
    assert len(captured) == 1
    assert captured[0]["inputs"].get("user_turn") is None


def test_the_tasks_route_stores_the_quiz_card_user_turn(planner_db, pg_factory, tmp_path):
    app, email, _, _ = _route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    conversation = str(uuid4())
    user_turn = {
        "type": "quiz_answers",
        "quiz_id": QUIZ_ID,
        "answers": [
            {"question_id": "qa", "choice_id": "o2"},
            {"question_id": "qb", "text": "don't know"},
        ],
    }
    message = "1. Carbon dioxide\n2. don't know"
    with TestClient(app) as learner:
        _login(learner, email)
        csrf = learner.get("/api/v1/auth/session").json()["csrf_token"]
        started = learner.post(
            "/api/v1/agent/tasks",
            json={
                "task_type": "home_chat",
                "inputs": {
                    "message": message,
                    "conversation_id": conversation,
                    "user_turn": user_turn,
                },
            },
            headers={**ORIGIN, "X-CSRF-Token": csrf, "Idempotency-Key": f"quiz-{uuid4()}"},
        )
    assert started.status_code == 202, started.text
    with pg_factory() as session:
        row = session.get(AgentTask, UUID(started.json()["id"]))
        assert row is not None
        assert row.inputs["message"] == message
        assert row.inputs["conversation_id"] == conversation
        assert _without_nones(row.inputs["user_turn"]) == user_turn
