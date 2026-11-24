"""Platform worker entry point that includes the agent gateway.

The bare worker (`mytutoros.platform.worker.main()`) has no agent gateway, so queued
agent jobs would never run. Started by Start-PlatformWorker.ps1; do not run by hand.
"""
import logging

from mytutoros.app.platform_agent import agent_gateway
from mytutoros.platform.worker import main

# Warnings and errors from anywhere in the worker reach its log, including the Langfuse SDK's
# export failures. The tracer's start-up state is INFO, shown for the tracing logger only.
logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("mytutoros.platform.agent.tracing").setLevel(logging.INFO)

main(agent_gateway=agent_gateway())
