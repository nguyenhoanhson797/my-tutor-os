# Optional agent host and upstream grants

Product PostgreSQL remains canonical. Optional assistance uses the real DeepTutor
SDK facade and durable TurnApplicationService in a worker-private single-host
container. Its capability registry exposes only a tool-free response capability.
No default chat pipeline, plugin, MCP, shell, arbitrary URL ingestion, publication,
access-grant or learning-plan mutation is executable from the assistant.

The upstream identity is an ordinary `user`, scoped to a server-derived tenant
and subject directory. Product role and prompt text never change this identity.
The upstream model grant gate must accept an explicitly supplied model selection;
there is no administrator role, monkey patch, automatically created grant, or
fallback to an operator's model credentials.

The selected optional provider is an OpenAI-compatible endpoint configured with
`PLATFORM_LLM_BASE_URL=https://api.ai-box.vn/v1` and
`PLATFORM_LLM_MODEL=ds/deepseek-flash`. Its key is read only from
`PLATFORM_LLM_API_KEY`, supplied by the user in ignored `runtime/platform.env`
and imported into the process environment. No key is stored in product code,
logged, or displayed. Configuration does not activate the gateway.

The approved ordinary-user model grant path is not yet verified. The shipped
gateway is disabled and returns HTTP 503. A configured provider callback alone does not open
the gate. Enabling live assistance requires separately approved provider/data
handling and an ordinary-user upstream model grant. Offline response fixtures
exercise capability schema, tool denial and accounting without granting authority.
Live inference and fully grant-enabled SDK execution remain unverified.

All upstream state belongs below `PLATFORM_AGENT_STATE_ROOT/<tenant UUID hex>/
<subject UUID hex>`. The default is `runtime/platform-agent` relative to the
application process directory. `StorageAdapter`, `scoped_workspace_id` and
`subject_roots` supply deterministic server-only scope/lifecycle mapping.
Workers inject the rollback-resistant deletion ledger on polling, execution and
heartbeat sessions. Missing authority fails closed.
