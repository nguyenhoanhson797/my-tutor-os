"""Local eval report: the same scores Langfuse receives, written to ``output/``.

The exam has to show results without a Langfuse account, so the runner always produces this
report. It is git-ignored, contains no secrets (payloads pass through ``redaction``), and holds:

- per-case scores: success, trajectory match, tool correctness, refusal correctness, cost, latency
- a summary: pass rate per score, total tokens, total USD, wall time
- the case ids that failed, so a reviewer can jump straight to them.
"""

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
import json
from pathlib import Path

from ..tracing.redaction import redact_mapping

SCORE_NAMES = (
    "success",
    "trajectory",
    "tool_correctness",
    "refusal",
    "mode",
    "retrieval",
    "cost_usd",
    "latency_ms",
)


@dataclass
class CaseResult:
    case_id: str
    mode: str
    scores: dict[str, float] = field(default_factory=dict)
    detail: dict = field(default_factory=dict)
    error: str | None = None


@dataclass
class RunReport:
    run_id: str
    started_at: str
    finished_at: str
    model: str
    provider: str
    results: list[CaseResult] = field(default_factory=list)

    @property
    def total_usd(self):
        return sum(result.scores.get("cost_usd", 0.0) for result in self.results)

    @property
    def total_tokens(self):
        return int(sum(result.detail.get("total_tokens", 0) for result in self.results))

    def summary(self):
        total = len(self.results)
        passed = sum(1 for result in self.results if result.scores.get("success") == 1.0)
        return {
            "cases": total,
            "passed": passed,
            "failed": total - passed,
            "pass_rate": round(passed / total, 4) if total else 0.0,
            "total_usd": round(self.total_usd, 6),
            "total_tokens": self.total_tokens,
            "mean_latency_ms": round(
                sum(result.scores.get("latency_ms", 0.0) for result in self.results) / total, 1
            )
            if total
            else 0.0,
            "failed_ids": [
                result.case_id for result in self.results if result.scores.get("success") != 1.0
            ],
        }


def _json_ready(value):
    return redact_mapping(json.loads(json.dumps(value, default=str)))


def write_report(report: RunReport, output_dir):
    """Write ``<run_id>.json`` and ``<run_id>.md``; return both paths."""
    directory = Path(output_dir)
    directory.mkdir(parents=True, exist_ok=True)
    summary = report.summary()
    payload = _json_ready(
        {
            "run_id": report.run_id,
            "started_at": report.started_at,
            "finished_at": report.finished_at,
            "provider": report.provider,
            "model": report.model,
            "summary": summary,
            "results": [asdict(result) for result in report.results],
        }
    )
    json_path = directory / f"{report.run_id}.json"
    json_path.write_text(json.dumps(payload, indent=2, sort_keys=True), encoding="utf-8")
    md_path = directory / f"{report.run_id}.md"
    md_path.write_text(render_markdown(report, summary), encoding="utf-8")
    return json_path, md_path


def render_markdown(report: RunReport, summary=None):
    summary = summary or report.summary()
    lines = [
        f"# Eval run {report.run_id}",
        "",
        f"- started: {report.started_at}",
        f"- finished: {report.finished_at}",
        f"- provider/model: {report.provider} / {report.model}",
        f"- cases: {summary['cases']} ({summary['passed']} passed, {summary['failed']} failed)",
        f"- pass rate: {summary['pass_rate']:.0%}",
        f"- spend: ${summary['total_usd']:.4f} over {summary['total_tokens']} tokens",
        f"- mean latency: {summary['mean_latency_ms']} ms",
        "",
        "| case | mode | success | trajectory | tools | refusal | mode ok | usd | ms |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for result in report.results:
        scores = result.scores
        lines.append(
            "| {case} | {mode} | {success} | {traj} | {tools} | {refusal} | {mode_ok} | {usd:.4f} | {ms:.0f} |".format(
                case=result.case_id,
                mode=result.mode,
                success="pass" if scores.get("success") == 1.0 else "FAIL",
                traj="pass" if scores.get("trajectory") == 1.0 else "-",
                tools="pass" if scores.get("tool_correctness") == 1.0 else "-",
                refusal="pass" if scores.get("refusal") == 1.0 else "-",
                mode_ok="pass" if scores.get("mode") == 1.0 else "-",
                usd=scores.get("cost_usd", 0.0),
                ms=scores.get("latency_ms", 0.0),
            )
        )
    if summary["failed_ids"]:
        lines += ["", "## Failed", "", *[f"- {case_id}" for case_id in summary["failed_ids"]]]
    return "\n".join(lines) + "\n"


def now() -> str:
    return datetime.now(UTC).isoformat()
