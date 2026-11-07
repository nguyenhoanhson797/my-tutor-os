"""Validated, inert course packages. Packages never execute code or fetch URLs."""


def register(registry):
    from mytutoros.platform.jobs.service import JobHandler
    from mytutoros.platform.portability.router import router
    from mytutoros.platform.portability.service import export_worker, import_worker

    registry.register_domain(
        "portability",
        router,
        job_handlers={
            "package.export": JobHandler("release.export", export_worker),
            "package.import": JobHandler("asset.read", import_worker),
        },
    )
