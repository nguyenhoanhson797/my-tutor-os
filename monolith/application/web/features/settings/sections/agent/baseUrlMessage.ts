/**
 * Plain-words text for a refused Base URL.
 *
 * The reasons are the SSRF guard's own codes (`network_guard.py`). Every
 * sentence is a literal `t()` call so the i18n audit sees it; the URL the user
 * typed is never echoed.
 */
export function baseUrlMessage(t: (key: string) => string, reason: string): string {
  switch (reason) {
    case "private_address":
      return t(
        "That address is private or local, so the server will not call it. Use a public https:// endpoint.",
      );
    case "https_only":
      return t("The Base URL must start with https://.");
    case "metadata_host":
      return t("That host is not allowed. Use your provider's public https:// endpoint.");
    case "credentials":
      return t("Remove the username and password from the Base URL.");
    case "query_or_fragment":
      return t("Remove anything after the path: no ? and no #.");
    case "unresolvable":
      return t("The server could not find that host. Check the spelling.");
    case "bad_port":
      return t("The port number in the Base URL is not valid.");
    case "too_long":
      return t("That Base URL is too long. Keep it under 500 characters.");
    case "too_many_addresses":
      return t("That host resolves to too many addresses. Use a different endpoint.");
    case "required":
    case "missing_host":
      return t("Enter the endpoint URL, e.g. https://api.example.com/v1");
    default:
      return t("This Base URL is not allowed. Use a public https:// endpoint.");
  }
}
