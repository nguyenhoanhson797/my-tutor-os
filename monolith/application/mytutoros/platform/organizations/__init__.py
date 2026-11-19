def register(registry):
    from mytutoros.platform.organizations.router import router

    registry.register_domain("organizations", router)
