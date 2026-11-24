"""The eval harness's wiring for a live run: the schema it builds and the platform settings it uses.

No database and no model. These pin the two causes of the first live blocker: a table declared
outside ``models.py`` was missing from the throwaway schema, and an unknown provider label was
forwarded to the platform, which refuses it on every turn.
"""

from mytutoros.platform.agent.evals.suite import cli, harness
from mytutoros.platform.database import Base


def test_every_platform_table_is_registered_before_the_throwaway_schema_is_created():
    harness._import_every_platform_model_module()
    tables = set(Base.metadata.tables)
    # agent/events.py is not a models.py module. Before the fix nothing imported it, so its table
    # was missing from the schema and the first read failed.
    assert "platform_agent_events" in tables
    assert "platform_agent_tasks" in tables
    assert "platform_jobs" in tables


def test_an_unknown_provider_label_is_not_forwarded_to_the_platform():
    env = {
        "LLM_PROVIDER_NAME": "acme-gateway",
        "LLM_PROVIDER_URL": "https://llm.example.test/v1",
        "LLM_PROVIDER_MODEL": "model-x",
        "LLM_PROVIDER_KEY": "key-x",
    }
    values = cli.platform_settings_from(env)
    assert values["PLATFORM_LLM_PROVIDER"] is None
    assert values["PLATFORM_LLM_BASE_URL"] == "https://llm.example.test/v1"
    assert values["PLATFORM_LLM_MODEL"] == "model-x"
    assert values["PLATFORM_LLM_API_KEY"] == "key-x"


def test_a_registry_provider_name_is_forwarded():
    assert (
        cli.platform_settings_from({"LLM_PROVIDER_NAME": "openai"})["PLATFORM_LLM_PROVIDER"]
        == "openai"
    )


def test_a_lesson_chat_sends_no_client_thread_id():
    # The server derives a lesson's thread from the enrollment and lesson, and refuses any other id.
    from types import SimpleNamespace
    from uuid import uuid4

    from mytutoros.platform.agent.evals.suite import live

    course = SimpleNamespace(enrollment_id=uuid4(), lesson_id=uuid4(), course_id=uuid4())
    world = SimpleNamespace(learner_course=course)
    case = SimpleNamespace(task_type="learner_chat", seed={})
    inputs = live._inputs(case, world, {"user": "What is a root?"}, str(uuid4()))
    assert "conversation_id" not in inputs
    assert inputs["enrollment_id"] == str(course.enrollment_id)
    assert inputs["lesson_id"] == str(course.lesson_id)


def test_a_builder_chat_keeps_its_conversation_id():
    from types import SimpleNamespace
    from uuid import uuid4

    from mytutoros.platform.agent.evals.suite import live

    course = SimpleNamespace(enrollment_id=uuid4(), lesson_id=uuid4(), course_id=uuid4())
    world = SimpleNamespace(learner_course=course)
    case = SimpleNamespace(task_type="builder_chat", seed={"course": {"title": "t"}})
    conversation = str(uuid4())
    inputs = live._inputs(case, world, {"user": "Rename lesson 2."}, conversation)
    assert inputs["conversation_id"] == conversation
    assert inputs["course_id"] == str(course.course_id)
