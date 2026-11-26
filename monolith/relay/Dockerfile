# Standalone service: it must not import the monolith.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY relay ./relay

# Configuration is environment only; never bake a value into the image. Names:
#   core      RELAY_PROVIDER, RELAY_INSTALLS (optional with registration),
#             RELAY_LOG_SALT, RELAY_TRUST_PROXY
#   provider  RELAY_BREVO_HOST, RELAY_BREVO_PORT, RELAY_BREVO_LOGIN,
#             RELAY_BREVO_KEY, RELAY_BREVO_FROM, RELAY_BREVO_FROM_NAME
#   limits    RELAY_INSTALL_HOURLY, RELAY_INSTALL_DAILY, RELAY_RECIPIENT_HOURLY,
#             RELAY_IP_HOURLY, RELAY_GLOBAL_HOURLY, RELAY_GLOBAL_DAILY,
#             RELAY_MAX_BODY_BYTES, RELAY_CLOCK_SKEW_SECONDS, RELAY_NONCE_TTL_SECONDS
#   register  RELAY_STATE_PATH, RELAY_REGISTRY_KEY, RELAY_REVOKED_INSTALLS,
#             RELAY_REGISTRATION_PER_IP_DAILY, RELAY_REGISTRATION_PER_IP_MONTHLY,
#             RELAY_REGISTRATION_GAP_SECONDS, RELAY_REGISTRATION_GLOBAL_DAILY,
#             RELAY_REGISTRY_MAX_INSTALLS
# RELAY_STATE_PATH must point into a volume writable by uid 10001 for
# registration; without it the relay only accepts RELAY_INSTALLS. With it,
# RELAY_INSTALLS may be empty: a public relay needs no static install.

RUN useradd --create-home --uid 10001 relay
USER relay

EXPOSE 8080
# One worker by design: nonces and rate limits are in this process's memory.
CMD ["uvicorn", "relay.app:create_default_app", "--factory", \
     "--host", "0.0.0.0", "--port", "8080", \
     "--workers", "1", "--no-access-log", "--no-server-header"]
