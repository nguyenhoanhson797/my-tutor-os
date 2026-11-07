def register(registry):
    from mytutoros.platform.courses.service import register_course_read_policy
    from mytutoros.platform.sharing.router import router
    from mytutoros.platform.sharing.service import evaluate_read_policy

    register_course_read_policy(evaluate_read_policy)
    registry.register_domain("sharing", router)
