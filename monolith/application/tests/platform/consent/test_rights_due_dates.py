"""Acknowledgement and completion due dates for a data-subject request (offline, no database)."""

from datetime import datetime, timedelta, timezone

from mytutoros.platform.consent import rights


def test_acknowledgement_is_two_working_days_and_skips_the_weekend():
    monday = datetime(2026, 12, 7, 9, 0, tzinfo=timezone.utc)
    assert rights.acknowledge_due(monday) == datetime(2026, 12, 9, 9, 0, tzinfo=timezone.utc)
    friday = datetime(2026, 12, 11, 9, 0, tzinfo=timezone.utc)
    assert rights.acknowledge_due(friday) == datetime(2026, 12, 15, 9, 0, tzinfo=timezone.utc)


def test_completion_periods_match_the_notice_spec():
    received = datetime(2026, 12, 7, 9, 0, tzinfo=timezone.utc)
    assert rights.completion_due("access", received) == received + timedelta(days=10)
    assert rights.completion_due("rectification", received) == received + timedelta(days=10)
    assert rights.completion_due("erasure", received) == received + timedelta(days=20)
    assert rights.completion_due("restriction", received) == received + timedelta(days=15)
    assert rights.completion_due("objection", received) == received + timedelta(days=15)
    assert rights.completion_due("withdraw_consent", received) == received + timedelta(days=15)
