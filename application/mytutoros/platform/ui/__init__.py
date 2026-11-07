def register(registry):
    from mytutoros.platform.ui.router import router

    registry.register_domain("ui", router)
