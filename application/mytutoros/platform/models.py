"""Foundation model inventory. Feature migrations import their own models."""

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.events.models import ConsumerReceipt, OutboxEvent
from mytutoros.platform.identity.models import AuthSession, IdentityToken, Membership, Tenant, User
from mytutoros.platform.jobs.models import Job

FOUNDATION_TABLES = [
    model.__table__
    for model in (
        User,
        Tenant,
        Membership,
        AuthSession,
        IdentityToken,
        Asset,
        Job,
        OutboxEvent,
        ConsumerReceipt,
    )
]
