import re

from mytutoros.platform.errors import PlatformError


def grade_response(block: dict, response: dict) -> dict:
    kind, data = block["type"], block["data"]
    key = data["answer"]
    expected = {
        "quiz.single_choice": "option_id",
        "quiz.multiple_choice": "option_ids",
        "quiz.true_false": "value",
        "quiz.fill_blank": "text",
    }.get(kind)
    if expected is None or not isinstance(response, dict) or set(response) != {expected}:
        raise PlatformError("validation_error", "Invalid assessment response")
    value = response[expected]
    if kind == "quiz.true_false":
        if type(value) is not bool:
            raise PlatformError("validation_error", "Response must be a boolean")
        passed = value == key["value"]
    elif kind in {"quiz.single_choice", "quiz.multiple_choice"}:
        options = {option["id"] for option in data["options"]}
        if kind == "quiz.single_choice":
            if not isinstance(value, str) or value not in options:
                raise PlatformError("validation_error", "Unknown option")
            passed = value == key["option_id"]
        else:
            if (
                not isinstance(value, list)
                or any(not isinstance(item, str) for item in value)
                or len(value) != len(set(value))
                or not set(value) <= options
            ):
                raise PlatformError("validation_error", "Invalid option selection")
            passed = set(value) == set(key["option_ids"])
    else:
        if not isinstance(value, str) or len(value) > 10000:
            raise PlatformError("validation_error", "Invalid text response")

        def normalize(text):
            if key["trim"]:
                text = text.strip()
            if key["collapse_whitespace"]:
                text = re.sub(r"\s+", " ", text)
            return text if key["case_sensitive"] else text.casefold()

        passed = normalize(value) in {normalize(answer) for answer in key["accepted"]}
    return {"score": float(passed), "max_score": 1.0, "passed": passed}


def upgrade_mapping(old_blocks, new_blocks, mapping, completed_block_ids):
    old, new = {b["id"]: b for b in old_blocks}, {b["id"]: b for b in new_blocks}
    if (
        not isinstance(mapping, dict)
        or not set(mapping) <= old.keys()
        or not set(mapping.values()) <= new.keys()
        or len(mapping.values()) != len(set(mapping.values()))
    ):
        raise PlatformError("validation_error", "Invalid upgrade mapping")
    carried, reset = [], []
    for source, target in mapping.items():
        # Protected answers and completion policy participate in equivalence.
        equivalent = all(
            old[source].get(field) == new[target].get(field)
            for field in ("type", "schemaVersion", "data", "completionPolicy")
        )
        if source in completed_block_ids:
            (carried if equivalent else reset).append(target)
    return {"carried_block_ids": carried, "reset_block_ids": reset, "mapping": mapping}
