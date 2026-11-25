import unittest

from mtos_desktop import database


class DatabaseGuardTests(unittest.TestCase):
    def test_refuses_the_product_database_before_connecting(self):
        with self.assertRaises(ValueError):
            database.ensure("postgresql://unused", name="my_tutor_os")

    def test_refuses_any_other_name(self):
        with self.assertRaises(ValueError):
            database.ensure("postgresql://unused", name="postgres")


if __name__ == "__main__":
    unittest.main()
