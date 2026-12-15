import os
import sys
import types
import unittest
from unittest import mock

from mtos_desktop import template_password


class RoleGuardTests(unittest.TestCase):
    def test_refuses_role_names_that_could_break_out_of_the_statement(self):
        for role in [
            "",
            "mtos; DROP DATABASE mytutoros_desktop",
            "mtos--",
            "1mtos",
            "mtos x",
            'mtos"',
        ]:
            with self.assertRaises(ValueError, msg=role):
                template_password.set_password("postgresql://unused", role, "unused")

    def test_main_without_environment_is_a_usage_error(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(template_password.main(), 2)


class _FakeConnection:
    def __init__(self, record):
        self._record = record

    def execute(self, query, params=None):
        self._record.append((query, params))


class _FakeConnect:
    def __init__(self, record):
        self._connection = _FakeConnection(record)

    def __enter__(self):
        return self._connection

    def __exit__(self, *exc_info):
        return False


def _fake_psycopg(record):
    sql_module = types.SimpleNamespace()

    class SQL:
        def __init__(self, text):
            self.text = text

        def format(self, *parts):
            return {"sql": self.text, "parts": parts}

    class Identifier:
        def __init__(self, name):
            self.name = name

    class Literal:
        def __init__(self, value):
            self.value = value

    sql_module.SQL = SQL
    sql_module.Identifier = Identifier
    sql_module.Literal = Literal
    return types.SimpleNamespace(
        connect=lambda *args, **kwargs: _FakeConnect(record),
        sql=sql_module,
    )


class PasswordRenderingTests(unittest.TestCase):
    def test_password_is_a_client_side_literal_not_a_server_parameter(self):
        # Regression (item 475 packaged measurement): ALTER ROLE ... PASSWORD rejects
        # server parameters ($1 is a syntax error on a real server). The password must
        # arrive as a composed sql.Literal with no bound parameters at all. The real-PG
        # adoption test in tests/platform covers the live behavior; this pins the shape.
        record = []
        fake = _fake_psycopg(record)
        with mock.patch.dict(sys.modules, {"psycopg": fake, "psycopg.sql": fake.sql}):
            template_password.set_password("postgresql://unused", "mtos", "s3cret")

        self.assertEqual(len(record), 1)
        query, params = record[0]
        self.assertIsNone(params)
        self.assertEqual(query["sql"], "ALTER ROLE {} PASSWORD {}")
        identifier, literal = query["parts"]
        self.assertEqual(identifier.name, "mtos")
        self.assertEqual(literal.value, "s3cret")


if __name__ == "__main__":
    unittest.main()
