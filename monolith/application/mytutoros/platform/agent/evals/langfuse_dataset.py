"""Langfuse datasets and dataset runs for the eval suite.

The local report is the source of truth; Langfuse is the shared view. Nothing is sent unless
``LANGFUSE_ENABLED`` is true and both keys exist, and every payload passes through the same
redaction boundary as tracing, so a learner's prompt never leaves the process by default.

The adapter talks to the public REST API with an injected ``httpx`` client (as the test-connection
probe does) instead of importing the SDK: the runner must work with only ``httpx`` installed, and
tests can assert the exact request without a network or an account.
"""

from dataclasses import dataclass

import httpx

from ..tracing import TraceConfig
from ..tracing.redaction import redact_mapping


class DatasetRunError(RuntimeError):
    """A dataset operation was asked for when it cannot work. The message never holds a key."""


class _Missing(Exception):
    """404 from a read that may legitimately mean "not created yet"."""


@dataclass(frozen=True)
class DatasetItem:
    id: str
    case_id: str


class LangfuseDatasets:
    def __init__(self, config: TraceConfig, client=None, *, base_url=None):
        if not config.ready:
            raise DatasetRunError(
                "Langfuse dataset runs need LANGFUSE_ENABLED=true plus a public and secret key"
            )
        self._trace_content = config.trace_content
        self._client = client or httpx.Client(
            base_url=(base_url or config.host or "https://cloud.langfuse.com").rstrip("/"),
            auth=(config.public_key, config.secret_key),
            timeout=15.0,
            follow_redirects=False,
            trust_env=False,
        )

    def _payload(self, value):
        return redact_mapping(value, trace_content=self._trace_content)

    def _send(self, method, path, *, json=None, params=None):
        reply = self._client.request(method, path, json=json, params=params)
        if reply.status_code == 404:
            raise _Missing()
        if reply.status_code >= 400:
            raise DatasetRunError(f"Langfuse answered {reply.status_code} for {path}")
        return reply.json() if reply.content else {}

    def ensure_dataset(self, name: str) -> None:
        try:
            self._send("GET", f"/api/public/datasets/{name}")
            return
        except _Missing:
            pass
        self._send("POST", "/api/public/datasets", json={"name": name})

    def upsert_items(self, dataset: str, cases) -> list[DatasetItem]:
        """Upsert one item per case, keyed by case id, and return the server ids run items need.

        The prompt text is sent only when content tracing was explicitly enabled; otherwise the
        item names the case and its hash. The cases live in the repository, so a reviewer can
        read the prompt there, while the default path sends no authored text to a third party.
        """
        for case in cases:
            body = {
                "datasetName": dataset,
                "id": case.id,
                "input": {"case_id": case.id, "mode": case.mode},
                "expectedOutput": {"tools": list(case.tools), "refuse": case.refuse},
                "metadata": {
                    "case_id": case.id,
                    "tags": list(case.tags),
                    "forbidden_tools": list(case.forbidden_tools),
                    "must_not_contain": list(case.must_not_contain),
                },
            }
            if self._trace_content:
                body["input"]["prompt"] = case.prompt
            self._send("POST", "/api/public/dataset-items", json=self._payload(body))
        listed = self._send(
            "GET",
            "/api/public/dataset-items",
            params={"datasetName": dataset, "limit": 100},
        )
        items = []
        for raw in listed.get("data") or []:
            case_id = ((raw.get("metadata") or {}).get("case_id") or "").strip()
            if case_id:
                items.append(DatasetItem(id=str(raw.get("id")), case_id=case_id))
        return items

    def record_run(self, *, dataset: str, run_name: str, report, items) -> int:
        """Attach the report's scores to the dataset items. Returns the number of items sent."""
        by_case = {item.case_id: item.id for item in items}
        sent = 0
        for result in report.results:
            item_id = by_case.get(result.case_id)
            if item_id is None:
                continue
            scores = [
                {"name": name, "value": float(value)}
                for name, value in result.scores.items()
                if isinstance(value, (int, float))
            ]
            self._send(
                "POST",
                "/api/public/dataset-run-items",
                json=self._payload(
                    {
                        "runName": run_name,
                        "datasetItemId": item_id,
                        "metadata": {
                            "case_id": result.case_id,
                            "mode": result.mode,
                            "error": result.error,
                        },
                        "scores": scores,
                    }
                ),
            )
            sent += 1
        return sent
