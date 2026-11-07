"""Bocha (博查) search provider.

API: https://api.bochaai.com/v1/web-search

Bocha is a China-hosted search engine built for AI applications. Unlike the
``/v1/ai-search`` sibling endpoint, ``/v1/web-search`` returns plain SERP rows
with no model-written answer, so consolidation still supplies the answer.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

import requests

from ..base import BaseSearchProvider
from ..types import Citation, SearchResult, WebSearchResponse
from . import register_provider

# Accepted by the API; anything else is rejected rather than ignored.
_FRESHNESS = {"noLimit", "oneDay", "oneWeek", "oneMonth", "oneYear"}


@register_provider("bocha")
class BochaProvider(BaseSearchProvider):
    """Bocha web search provider."""

    description = "China-hosted SERP for AI apps (博查)"
    BASE_URL = "https://api.bochaai.com/v1/web-search"
    API_KEY_ENV_VARS = ("BOCHA_API_KEY", "SEARCH_API_KEY")

    def search(
        self,
        query: str,
        max_results: int = 5,
        freshness: str = "noLimit",
        summary: bool = True,
        timeout: int = 30,
        **kwargs: Any,
    ) -> WebSearchResponse:
        """Search Bocha.

        Args:
            query: Search query.
            max_results: Result cap. Bocha's own ``count`` accepts 1-50.
            freshness: Time window. One of ``noLimit``/``oneDay``/``oneWeek``/
                ``oneMonth``/``oneYear``, or a ``YYYY-MM-DD`` (optionally
                ``YYYY-MM-DD..YYYY-MM-DD``) range, which is passed through.
            summary: Ask for the long-form ``summary`` field per result. Left on
                because the short ``snippet`` alone is thin context for a model.
            timeout: Request timeout in seconds.
            **kwargs: Additional options, including ``base_url``.

        Returns:
            WebSearchResponse: Standardized search response.
        """
        payload, endpoint = self._build_payload(query, max_results, freshness, summary, kwargs)
        data = self._run_sync(endpoint, payload, timeout)
        return self._assemble(data, query)

    def _build_payload(
        self,
        query: str,
        max_results: int,
        freshness: str,
        summary: bool,
        kwargs: dict[str, Any],
    ) -> tuple[dict[str, Any], str]:
        # A dated range is legal too, so only bare words are validated.
        if freshness not in _FRESHNESS and not freshness[:1].isdigit():
            raise ValueError(
                f"Bocha freshness must be a date range or one of {sorted(_FRESHNESS)}, got {freshness!r}."
            )
        endpoint = str(kwargs.get("base_url") or self.BASE_URL)
        payload = {
            "query": query,
            "summary": summary,
            "freshness": freshness,
            "count": max(1, min(int(max_results), 50)),
        }
        return payload, endpoint

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

    def _run_sync(self, endpoint: str, payload: dict[str, Any], timeout: int) -> dict[str, Any]:
        request_kwargs: dict[str, Any] = {"headers": self._headers(), "json": payload}
        if self.proxy:
            request_kwargs["proxies"] = {"http": self.proxy, "https": self.proxy}
        resp = requests.post(endpoint, timeout=timeout, **request_kwargs)
        if resp.status_code != 200:
            raise Exception(f"Bocha API error: {resp.status_code} - {resp.text}")
        payload_json = resp.json()
        # Bocha wraps failures in a 200 with a non-zero code.
        if payload_json.get("code") not in (200, 0, None):
            raise Exception(f"Bocha API error: {payload_json.get('msg') or payload_json}")
        return payload_json.get("data") or {}

    async def research(
        self,
        query: str,
        max_results: int = 5,
        freshness: str = "noLimit",
        summary: bool = True,
        timeout: int = 30,
        **kwargs: Any,
    ) -> WebSearchResponse:
        """AS-friendly path; sync ``search`` above is unchanged."""
        payload, endpoint = self._build_payload(query, max_results, freshness, summary, kwargs)
        status, body, text = await self._async_post(
            endpoint,
            json=payload,
            headers=self._headers(),
            timeout=float(timeout),
            proxy=self.proxy,
        )
        if status != 200:
            raise Exception(f"Bocha API error: {status} - {text}")
        if body.get("code") not in (200, 0, None):
            raise Exception(f"Bocha API error: {body.get('msg') or body}")
        return self._assemble(body.get("data") or {}, query)

    def _assemble(self, data: dict[str, Any], query: str) -> WebSearchResponse:
        rows = ((data.get("webPages") or {}).get("value")) or []

        citations: list[Citation] = []
        search_results: list[SearchResult] = []
        for idx, row in enumerate(rows, 1):
            title = str(row.get("name", ""))
            url = str(row.get("url", ""))
            # `snippet` is the SERP blurb; `summary` is the longer extract.
            snippet = str(row.get("snippet", ""))
            content = str(row.get("summary", "") or "")
            site_name = str(row.get("siteName", "") or "")
            date = str(row.get("datePublished", "") or "")
            search_results.append(
                SearchResult(
                    title=title,
                    url=url,
                    snippet=snippet,
                    date=date,
                    source=site_name or "Bocha",
                    content=content,
                )
            )
            citations.append(
                Citation(
                    id=idx,
                    reference=f"[{idx}]",
                    url=url,
                    title=title,
                    snippet=snippet,
                    date=date,
                    source=site_name or "Bocha",
                    content=content,
                    icon=str(row.get("siteIcon", "") or ""),
                    website=site_name,
                )
            )

        return WebSearchResponse(
            query=query,
            answer="",
            provider="bocha",
            timestamp=datetime.now().isoformat(),
            model="bocha-web-search",
            citations=citations,
            search_results=search_results,
            metadata={"finish_reason": "stop"},
        )
