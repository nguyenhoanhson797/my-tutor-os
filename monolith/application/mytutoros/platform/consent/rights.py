from datetime import datetime, timedelta

# Periods from notices-and-consent.md section 3 (Decree 356/2025 Art. 5). The acknowledgement
# is counted in working days, the completion periods in calendar days.
ACKNOWLEDGE_WORKING_DAYS = 2
COMPLETION_DAYS = {
    "access": 10,
    "rectification": 10,
    "erasure": 20,
    "restriction": 15,
    "objection": 15,
    "withdraw_consent": 15,
}
REQUEST_TYPES = tuple(COMPLETION_DAYS)
OUTCOMES = ("completed", "refused", "partially_completed", "withdrawn_by_person")


def acknowledge_due(received_at: datetime) -> datetime:
    """Two working days after receipt, skipping Saturdays and Sundays."""
    due = received_at
    remaining = ACKNOWLEDGE_WORKING_DAYS
    while remaining:
        due += timedelta(days=1)
        if due.weekday() < 5:
            remaining -= 1
    return due


def completion_due(request_type: str, received_at: datetime) -> datetime:
    return received_at + timedelta(days=COMPLETION_DAYS[request_type])
