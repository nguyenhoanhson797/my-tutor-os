"""Desktop worker: the product's platform worker with the agent gateway (see monolith/runtime).

The same entry the monolith runs as Run-PlatformWorker.py. It needs no rate limiter, because the
worker serves no sign-in routes.
"""

import logging

from mytutoros.app.platform_agent import agent_gateway
from mytutoros.platform.worker import main


def run():
    logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    logging.getLogger("mytutoros.platform.agent.tracing").setLevel(logging.INFO)
    main(agent_gateway=agent_gateway())


if __name__ == "__main__":
    run()
