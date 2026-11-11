---
primitive: check
preset: check
schema: 1
mode: cmd
acceptance: true
cmd:
- python
- -m
- pytest
- application/tests/platform/agent/test_langgraph_runner.py
- -q
- --no-header
inputs:
- application/mytutoros/platform/agent/langgraph_runner.py
- application/mytutoros/platform/agent/tasks.py
- application/tests/platform/agent/test_langgraph_runner.py
timeout_s: 300
verifies:
- '[[add-the-langgraph-agent-engine]]'
---
# langgraph-adapter-tests
