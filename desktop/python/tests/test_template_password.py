import os
import unittest
from unittest import mock

from mtos_desktop import template_password


class RoleGuardTests(unittest.TestCase):
    def test_refuses_role_names_that_could_break_out_of_the_statement(self):
        for role in ["", "mtos; DROP DATABASE mytutoros_desktop", "mtos--", "1mtos", "mtos x", 'mtos"']:
            with self.assertRaises(ValueError, msg=role):
                template_password.set_password("postgresql://unused", role, "unused")

    def test_main_without_environment_is_a_usage_error(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(template_password.main(), 2)


if __name__ == "__main__":
    unittest.main()
