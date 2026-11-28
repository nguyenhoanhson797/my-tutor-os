"""Web paths that identity mail points at. The one place the backend names them.

``tests/platform/identity/test_mail_links.py`` checks each against the web app's own routes, so
a rename on either side fails a test instead of shipping a dead link.
"""

import urllib.parse

# web/app/(product)/verify-email/page.tsx reads the token from this query parameter.
VERIFY_EMAIL_PATH = "/verify-email"
VERIFY_EMAIL_TOKEN_PARAM = "token"
# web/features/platform/identity/AuthPage.tsx: password recovery is a form on the sign-in page.
# There is no recovery page that reads a token from the address.
SIGN_IN_PATH = "/signin"


def _absolute(public_base_url, path):
    return public_base_url.strip().rstrip("/") + path


def verification_link(public_base_url, token):
    query = urllib.parse.urlencode({VERIFY_EMAIL_TOKEN_PARAM: token}, quote_via=urllib.parse.quote)
    return _absolute(public_base_url, VERIFY_EMAIL_PATH) + "?" + query


def sign_in_link(public_base_url):
    return _absolute(public_base_url, SIGN_IN_PATH)
