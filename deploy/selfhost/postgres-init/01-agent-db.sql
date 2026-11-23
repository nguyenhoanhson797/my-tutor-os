-- The self-host stack runs two databases in one Postgres: the product API and the
-- Agent (its own migrations and LangGraph schema). Created once on first start.
CREATE DATABASE mytutoros_agent;
