from fastapi.testclient import TestClient

from tests.support import MutableClock, build_app, make_payload, post


def _send(client, **payload):
    return post(client, make_payload(**payload))


def app_client(app):
    # Kept as a small seam so tests read as "with app_client(app) as client".
    return TestClient(app)


def test_per_install_hourly_limit_is_five():
    app, provider, _clock = build_app(
        install_hourly=5, install_daily=100, ip_hourly=100
    )
    with app_client(app) as client:
        statuses = [
            _send(
                client, nonce=f"n-{index}", to=f"learner{index}@example.test"
            ).status_code
            for index in range(6)
        ]
    assert statuses == [202, 202, 202, 202, 202, 429]
    assert len(provider.messages) == 5


def test_per_install_daily_limit_is_twenty():
    app, provider, _clock = build_app(
        install_hourly=100, install_daily=20, ip_hourly=100
    )
    with app_client(app) as client:
        statuses = [
            _send(
                client, nonce=f"n-{index}", to=f"learner{index}@example.test"
            ).status_code
            for index in range(21)
        ]
    assert statuses[:20] == [202] * 20
    assert statuses[20] == 429
    assert len(provider.messages) == 20


def test_per_recipient_hourly_limit_is_three_and_ignores_case():
    app, provider, _clock = build_app(
        install_hourly=100, install_daily=100, ip_hourly=100
    )
    with app_client(app) as client:
        statuses = [
            _send(client, nonce=f"n-{index}", to="LEARNER@example.test").status_code
            for index in range(3)
        ]
        fourth = _send(client, nonce="n-3", to="learner@example.test")
    assert statuses == [202, 202, 202]
    assert fourth.status_code == 429
    assert fourth.json() == {"error": "rate_limited"}
    assert fourth.headers["retry-after"]
    assert len(provider.messages) == 3


def test_per_ip_limit_is_enforced():
    app, provider, _clock = build_app(
        install_hourly=100, install_daily=100, recipient_hourly=100, ip_hourly=2
    )
    with app_client(app) as client:
        statuses = [
            _send(
                client, nonce=f"n-{index}", to=f"learner{index}@example.test"
            ).status_code
            for index in range(3)
        ]
    assert statuses == [202, 202, 429]
    assert len(provider.messages) == 2


def test_limits_are_sliding_and_release_after_the_window():
    clock = MutableClock()
    app, provider, _clock = build_app(
        clock=clock,
        install_hourly=2,
        install_daily=100,
        recipient_hourly=100,
        ip_hourly=100,
    )
    with app_client(app) as client:
        assert _send(client, nonce="n-1", to="one@example.test").status_code == 202
        assert _send(client, nonce="n-2", to="two@example.test").status_code == 202
        assert _send(client, nonce="n-3", to="three@example.test").status_code == 429
        clock.advance(3601)
        payload = make_payload(nonce="n-4", to="four@example.test")
        payload["issued_at"] = int(clock.value)
        assert post(client, payload).status_code == 202
    assert len(provider.messages) == 3


def test_rate_limited_request_does_not_reach_the_provider():
    app, provider, _clock = build_app(
        install_hourly=1, install_daily=100, recipient_hourly=100, ip_hourly=100
    )
    with app_client(app) as client:
        assert _send(client, nonce="n-1", to="one@example.test").status_code == 202
        assert _send(client, nonce="n-2", to="two@example.test").status_code == 429
    assert len(provider.messages) == 1


def test_trusted_proxy_uses_the_last_forwarded_entry():
    app, provider, _clock = build_app(
        trust_proxy=True,
        install_hourly=100,
        install_daily=100,
        recipient_hourly=100,
        ip_hourly=1,
    )
    with app_client(app) as client:
        first = post(
            client,
            make_payload(nonce="n-1", to="one@example.test"),
            headers={"X-Forwarded-For": "198.51.100.9, 203.0.113.1"},
        )
        second = post(
            client,
            make_payload(nonce="n-2", to="two@example.test"),
            headers={"X-Forwarded-For": "198.51.100.9, 203.0.113.2"},
        )
        third = post(
            client,
            make_payload(nonce="n-3", to="three@example.test"),
            headers={"X-Forwarded-For": "203.0.113.99, 203.0.113.1"},
        )
    assert first.status_code == 202
    assert second.status_code == 202
    assert third.status_code == 429
    assert len(provider.messages) == 2
