import unittest

from mtos_desktop import database


class DatabaseGuardTests(unittest.TestCase):
    def test_refuses_the_product_database_before_connecting(self):
        with self.assertRaises(ValueError):
            database.ensure("postgresql://unused", name="my_tutor_os")

    def test_refuses_any_other_name(self):
        with self.assertRaises(ValueError):
            database.ensure("postgresql://unused", name="postgres")


class ClassifyTests(unittest.TestCase):
    def test_windows_socket_pressure_is_retryable(self):
        error = OSError("connection failed: A non-blocking socket operation could not be completed immediately.")
        self.assertEqual(database.classify(error), (True, "socket busy (WSAEWOULDBLOCK)"))

    def test_server_starting_up_is_retryable_by_sqlstate(self):
        error = Exception("anything")
        error.sqlstate = "57P03"
        # The desktop's dbinit.isRecoveryMessage matches these exact labels: changing one side
        # alone turns a slow recovery into the fatal "could not prepare its local database" dialog.
        self.assertEqual(database.classify(error), (True, "server busy (SQLSTATE 57P03)"))
        self.assertEqual(
            database.classify(OSError("the database system is starting up")),
            (True, "server is starting up"),
        )

    def test_a_wrong_password_is_not_retryable_and_the_label_hides_the_message(self):
        error = Exception("password authentication failed for user mtos with secret-value")
        error.sqlstate = "28P01"
        retryable, label = database.classify(error)
        self.assertFalse(retryable)
        self.assertNotIn("secret-value", label)


if __name__ == "__main__":
    unittest.main()
