def register(registry):
    from mytutoros.platform.paths.router import router

    registry.register_domain("paths", router)
