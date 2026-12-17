"""The AGENT.md validator: every refusal names the file and the field."""

from pathlib import Path

import pytest

from mytutoros.platform.agent import agent_files
from mytutoros.platform.agent.agent_files import AgentFileError, parse_agent_file

SAFE = frozenset({"outline.read", "lesson.read", "lesson.search"})


def write(root: Path, name: str, front: str, body: str = "Do the task.\n") -> Path:
    directory = root / name
    directory.mkdir(parents=True)
    path = directory / "AGENT.md"
    path.write_text(f"---\n{front}\n---\n\n{body}", encoding="utf-8")
    return path


def valid_front(name: str = "helper") -> str:
    return (
        f"name: {name}\n"
        "description: Helps with one thing.\n"
        "tools: [lesson.read]\n"
        "skills: []\n"
        "modes: [chat, teach]\n"
        "budget: {steps: 4, tokens: 1000}"
    )


def test_a_valid_file_parses_with_its_body_unchanged(tmp_path):
    path = write(tmp_path, "helper", valid_front(), "Line one.\n\nLine two.\n")
    parsed = parse_agent_file(path, safe_tools=SAFE)
    assert parsed.name == "helper"
    assert parsed.description == "Helps with one thing."
    assert parsed.tools == {"lesson.read"}
    assert parsed.modes == ("chat", "teach")
    assert parsed.budget == {"steps": 4, "tokens": 1000}
    assert parsed.system_prompt == "Line one.\n\nLine two."


def test_skills_are_parsed_and_capped(tmp_path):
    front = valid_front().replace("skills: []", "skills: [fact-check, house-style]")
    parsed = parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)
    assert parsed.skills == ("fact-check", "house-style")


def test_modes_default_to_all_three(tmp_path):
    front = "\n".join(line for line in valid_front().splitlines() if not line.startswith("modes:"))
    parsed = parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)
    assert parsed.modes == ("chat", "build", "teach")


def test_an_unknown_field_is_refused(tmp_path):
    front = valid_front() + "\nowner: attacker/model"
    with pytest.raises(AgentFileError, match="unknown field.*owner"):
        parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)


def test_model_defaults_to_inherit_and_accepts_a_wire_name(tmp_path):
    parsed = parse_agent_file(write(tmp_path, "helper", valid_front()), safe_tools=SAFE)
    assert parsed.model == "inherit" and parsed.params == {}
    explicit = parse_agent_file(
        write(tmp_path, "explicit", valid_front("explicit") + "\nmodel: inherit"),
        safe_tools=SAFE,
    )
    assert explicit.model == "inherit"
    wire = parse_agent_file(
        write(tmp_path, "wire", valid_front("wire") + "\nmodel: gpt-4.1"), safe_tools=SAFE
    )
    assert wire.model == "gpt-4.1"
    longest = parse_agent_file(
        write(tmp_path, "longest", valid_front("longest") + "\nmodel: " + "m" * 200),
        safe_tools=SAFE,
    )
    assert len(longest.model) == 200


@pytest.mark.parametrize(
    "front,message",
    [
        ("model: 42", "model must be a string"),
        ("model: ''", "model must be a non-empty string"),
        ("model: " + "x" * 201, "model is longer than 200"),
        ("params: {api_key: sneak}", "params.api_key"),
        ("params: {temperature: 3}", "params.temperature"),
        ("params: {top_p: true}", "params.top_p"),
        ("params: [1, 2]", "params must be a mapping"),
        ("params: {a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, i: 9}", "more than 8"),
    ],
)
def test_bad_model_or_params_are_refused(tmp_path, front, message):
    with pytest.raises(AgentFileError, match=message):
        parse_agent_file(write(tmp_path, "helper", valid_front() + "\n" + front), safe_tools=SAFE)


def test_params_are_validated_and_normalized(tmp_path):
    front = valid_front() + "\nparams: {temperature: 1, top_p: 0.5, max_output_tokens: 100}"
    parsed = parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)
    assert parsed.params == {"temperature": 1.0, "top_p": 0.5, "max_output_tokens": 100}


def test_eight_params_keys_are_accepted_and_unknown_keys_refused(tmp_path):
    eight = valid_front("eight") + (
        "\nparams: {temperature: 0.2, top_p: 0.5, max_output_tokens: 10,"
        " reasoning_effort: low, api_key: a, base_url: b, stream: true, top_k: 3}"
    )
    # Eight keys pass the count check; the first key outside the memo set is refused by name.
    with pytest.raises(AgentFileError, match="params.api_key: unknown_param"):
        parse_agent_file(write(tmp_path, "eight", eight), safe_tools=SAFE)
    nine = valid_front("nine") + (
        "\nparams: {temperature: 0.2, top_p: 0.5, max_output_tokens: 10,"
        " reasoning_effort: low, a: 1, b: 2, c: 3, d: 4, e: 5}"
    )
    with pytest.raises(AgentFileError, match="more than 8"):
        parse_agent_file(write(tmp_path, "nine", nine), safe_tools=SAFE)
    mixed = valid_front("mixed") + "\nparams: {temperature: 0.4, api_key: sneak}"
    with pytest.raises(AgentFileError, match="params.api_key: unknown_param"):
        parse_agent_file(write(tmp_path, "mixed", mixed), safe_tools=SAFE)


def test_a_boolean_is_never_a_number(tmp_path):
    front = valid_front("boolean") + "\nparams: {max_output_tokens: true}"
    with pytest.raises(AgentFileError, match="params.max_output_tokens: must_be_integer"):
        parse_agent_file(write(tmp_path, "boolean", front), safe_tools=SAFE)


def test_params_out_of_range_names_the_reason(tmp_path):
    for index, (front, reason) in enumerate(
        (
            ("params: {reasoning_effort: ultra}", "unknown_reasoning_effort"),
            ("params: {max_output_tokens: 0}", "out_of_range"),
        )
    ):
        name = f"range{index}"
        with pytest.raises(AgentFileError, match=reason):
            parse_agent_file(
                write(tmp_path, name, valid_front(name) + "\n" + front), safe_tools=SAFE
            )


def test_an_unknown_tool_is_refused(tmp_path):
    front = valid_front().replace("[lesson.read]", "[lesson.read, propose.add_block]")
    with pytest.raises(AgentFileError, match="unknown tool.*propose.add_block"):
        parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)


def test_the_name_must_match_its_directory(tmp_path):
    with pytest.raises(AgentFileError, match="does not match its directory"):
        parse_agent_file(write(tmp_path, "other", valid_front()), safe_tools=SAFE)


def test_a_repeated_tool_is_refused(tmp_path):
    front = valid_front().replace("[lesson.read]", "[lesson.read, lesson.read]")
    with pytest.raises(AgentFileError, match="repeats 'lesson.read'"):
        parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)


def test_an_unknown_mode_is_refused(tmp_path):
    front = valid_front().replace("[chat, teach]", "[chat, grade]")
    with pytest.raises(AgentFileError, match="unknown mode.*grade"):
        parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)


def test_an_unknown_budget_field_is_refused(tmp_path):
    front = valid_front().replace("{steps: 4, tokens: 1000}", "{steps: 4, usd: 2}")
    with pytest.raises(AgentFileError, match="budget field.*usd"):
        parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)


def test_a_negative_budget_is_refused(tmp_path):
    front = valid_front().replace("{steps: 4, tokens: 1000}", "{steps: -1, tokens: 1000}")
    with pytest.raises(AgentFileError, match="budget.steps"):
        parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)


def test_tools_are_required(tmp_path):
    front = "\n".join(line for line in valid_front().splitlines() if not line.startswith("tools:"))
    with pytest.raises(AgentFileError, match="tools is required"):
        parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)


def test_an_empty_body_is_refused(tmp_path):
    with pytest.raises(AgentFileError, match="body .* is empty"):
        parse_agent_file(write(tmp_path, "helper", valid_front(), "\n"), safe_tools=SAFE)


def test_missing_frontmatter_is_refused(tmp_path):
    directory = tmp_path / "helper"
    directory.mkdir()
    path = directory / "AGENT.md"
    path.write_text("Just a prompt.\n", encoding="utf-8")
    with pytest.raises(AgentFileError, match="missing YAML frontmatter"):
        parse_agent_file(path, safe_tools=SAFE)


def test_malformed_yaml_is_refused(tmp_path):
    front = "name: [unclosed\n"
    with pytest.raises(AgentFileError, match="not valid YAML"):
        parse_agent_file(write(tmp_path, "helper", front), safe_tools=SAFE)


def test_text_parses_without_a_directory():
    # A stored user document has no directory: the name check is the slug pattern only, and
    # the same document validates through the shared core (item 77 slice A).
    text = f"---\n{valid_front('fact-check')}\n---\n\nCheck it.\n"
    parsed = agent_files.parse_agent_text(text, safe_tools=SAFE)
    assert parsed.name == "fact-check"
    assert parsed.system_prompt == "Check it."
    assert parsed.source == Path("fact-check") / "AGENT.md"


def test_text_expected_name_is_checked_when_given():
    text = f"---\n{valid_front('fact-check')}\n---\n\nCheck it.\n"
    parsed = agent_files.parse_agent_text(text, safe_tools=SAFE, expected_name="fact-check")
    assert parsed.name == "fact-check"
    with pytest.raises(AgentFileError, match="does not match its directory 'house-style'"):
        agent_files.parse_agent_text(text, safe_tools=SAFE, expected_name="house-style")


def test_text_refusals_name_the_document_and_field():
    text = f"---\n{valid_front()}\nowner: attacker/model\n---\n\nDo it.\n"
    with pytest.raises(AgentFileError, match=r"AGENT\.md: unknown field.*owner"):
        agent_files.parse_agent_text(text, safe_tools=SAFE)


def test_a_missing_file_names_the_file(tmp_path):
    with pytest.raises(AgentFileError, match="helper/AGENT.md"):
        parse_agent_file(tmp_path / "helper" / "AGENT.md", safe_tools=SAFE)


def test_builtin_agents_are_the_two_read_only_ones():
    definitions = {item.name: item for item in agent_files.builtin_agents(SAFE)}
    assert set(definitions) == {"lesson-critic", "researcher"}
    assert definitions["lesson-critic"].tools == {"lesson.read", "outline.read"}
    assert definitions["researcher"].tools == {"lesson.read", "lesson.search", "outline.read"}
    assert definitions["lesson-critic"].skills == ()


def test_a_broken_builtin_file_fails_the_library(tmp_path, monkeypatch):
    (tmp_path / "helper").mkdir()
    (tmp_path / "helper" / "AGENT.md").write_text(
        "---\nname: helper\n---\n\nDo it.\n", encoding="utf-8"
    )
    monkeypatch.setattr(agent_files, "BUILTIN_AGENTS_ROOT", tmp_path)
    agent_files.builtin_agents.cache_clear()
    try:
        with pytest.raises(AgentFileError, match="description"):
            agent_files.builtin_agents(SAFE)
    finally:
        agent_files.builtin_agents.cache_clear()
