from datetime import date


def build_schedule(lessons, availability, completed, target_date, reviews=None):
    """Split durations into daily capacity, respecting stable-ID prerequisites."""
    capacities = {
        x["date"]: x["minutes"]
        for x in sorted(availability, key=lambda x: x["date"])
        if date.fromisoformat(x["date"]) <= target_date
    }
    items, assumptions, unscheduled = [], [], []
    done = set(completed)
    pending = [x for x in lessons if str(x["id"]) not in done]
    # Reviews use remaining capacity only; new required lessons keep priority.
    while pending:
        ready = next(
            (x for x in pending if set(map(str, x.get("prerequisites", []))) <= done), None
        )
        if ready is None:
            unscheduled.extend(
                {"lesson_id": str(x["id"]), "reason": "Unmet or cyclic prerequisites"}
                for x in pending
            )
            break
        pending.remove(ready)
        lid = str(ready["id"])
        duration = ready.get("estimated_minutes") or 25
        if not ready.get("estimated_minutes"):
            assumptions.append(f"Lesson {lid} uses the default 25-minute estimate.")
        if sum(capacities.values()) < duration:
            unscheduled.append(
                {"lesson_id": lid, "reason": "Insufficient availability before target date"}
            )
            continue
        remaining = duration
        for day, capacity in capacities.items():
            minutes = min(remaining, capacity)
            if minutes:
                items.append(
                    {
                        "lesson_id": lid,
                        "title": ready.get("title", "Lesson"),
                        "date": day,
                        "minutes": minutes,
                        "kind": "lesson",
                        "status": "scheduled",
                        "rationale": "Next incomplete lesson; prerequisites are complete or scheduled first.",
                        "prerequisites": list(map(str, ready.get("prerequisites", []))),
                        "objectives": ready.get("objectives", []),
                    }
                )
                capacities[day] -= minutes
                remaining -= minutes
            if not remaining:
                break
        done.add(lid)
    for review in reviews or []:
        day = next(
            (
                day
                for day, capacity in capacities.items()
                if day >= review["due_date"] and capacity >= 10
            ),
            None,
        )
        if day:
            items.append(
                {
                    "lesson_id": review["lesson_id"],
                    "title": "Review",
                    "date": day,
                    "minutes": 10,
                    "kind": "review",
                    "status": "scheduled",
                    "rationale": review["rationale"],
                    "evidence_ids": review["evidence_ids"],
                }
            )
            capacities[day] -= 10
    return {
        "items": items,
        "assumptions": assumptions,
        "unscheduled": unscheduled,
        "rule_version": "deterministic-v1",
    }
