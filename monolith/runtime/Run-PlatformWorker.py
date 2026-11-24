"""Platform worker entry point that includes the agent gateway.

The bare worker (`mytutoros.platform.worker.main()`) has no agent gateway, so queued
agent jobs would never run. Started by Start-PlatformWorker.ps1; do not run by hand.
"""
from mytutoros.app.platform_agent import agent_gateway
from mytutoros.platform.worker import main

main(agent_gateway=agent_gateway())
