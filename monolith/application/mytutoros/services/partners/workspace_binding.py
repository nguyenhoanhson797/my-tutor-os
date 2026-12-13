"""A Partner may use one of its owner's registered content workspaces."""

from contextlib import contextmanager

from mytutoros.multi_user.context import auth_enabled, get_current_user
from mytutoros.multi_user.models import LOCAL_ADMIN_ID
from mytutoros.multi_user.paths import local_admin_user, user_context
from mytutoros.services.partners.interaction import actor_for_account
from mytutoros.services.partners.scope import partner_user
from mytutoros.services.workspace import WorkspaceError, get_content_workspace_service
from mytutoros.services.workspace.activity import data_activity
from mytutoros.services.workspace.context import workspace_context


def workspace_owner(owner_id: str):
    if not owner_id:
        # No recorded owner. Only AUTH-off single-user mode may read that as
        # the local administrator; with authentication on, an ownerless
        # partner must not execute inside the administrator's workspace tree.
        if auth_enabled():
            raise WorkspaceError("The partner's workspace owner is unavailable.")
        owner_id = LOCAL_ADMIN_ID
    if owner_id == LOCAL_ADMIN_ID:
        return local_admin_user()
    # Creation and configuration already have an authenticated owner. IM
    # turns instead reconstruct the saved account, refusing deleted users.
    caller = get_current_user()
    owner = caller if caller.id == owner_id else actor_for_account(owner_id)
    if owner is None:
        raise WorkspaceError("The partner's workspace owner is unavailable.")
    return owner


def validate_partner_workspace(workspace_id: str, owner_id: str) -> str:
    workspace_id = workspace_id.strip()
    if workspace_id:
        with user_context(workspace_owner(owner_id)), workspace_context(""):
            get_content_workspace_service().validate_chat_binding(workspace_id)
    return workspace_id


@contextmanager
def partner_content_context(partner_id: str, config):
    workspace_id = getattr(config, "workspace_id", "")
    if not workspace_id:
        with user_context(partner_user(partner_id, name=config.name)):
            yield
        return
    # Pin identity and data scope for the full turn, including async tools.
    # A shared activity lease prevents moving the workspace mid-generation.
    with user_context(workspace_owner(config.owner_id)), data_activity():
        get_content_workspace_service().validate_chat_binding(workspace_id)
        with workspace_context(workspace_id):
            yield
