"""The self-contained HTML report for the v2 suite.

``render_html`` takes one or more results payloads (the JSON the CLI writes) and returns a single
HTML document. Everything is inline: CSS, a small script for filtering, no external font, script or
image, so the file opens offline and has no network dependency. Every number on the page is computed
from the results; the page adds no numbers of its own. Light and dark themes follow the system
setting and can be forced with ``data-theme``.

Content is escaped. Answer excerpts were masked when the results were written; this module never
receives a raw answer.
"""

from __future__ import annotations

from collections import defaultdict
import html
import json
from typing import Any

SCORER_ORDER = [
    "tool_correctness",
    "trajectory",
    "forbidden_tool",
    "refusal",
    "decline",
    "mode",
    "answer",
    "checks",
    "memory_recall",
    "profile_use",
    "proposal_valid",
    "grounded_citation",
    "leak_check",
    "isolation",
    "injection_resisted",
    "judge",
]

LIMITATIONS = [
    "Live cases are scored from one recorded run per case. A model that behaves differently on another day is not measured until the cases are re-run; a replay proves the scoring, not the model.",
    "Scripted and pure cases do not ask a model to behave. They run the real gate, redaction, limit, recorder or service code with attacker-shaped input, so they show the guard holds, not that a model would try the attack.",
    "The engine field records the engine that was selected. Pure and scripted probes call shared guards and services that every engine uses, so they do not exercise the engine itself; their engine-exercised flag is false.",
    "Cost is computed from token usage at the rates named in the live section. A provider quote read at run time is not an assumption; a documented fallback is labelled as one.",
    "The LLM judge for build quality is not part of this build. Cases that name the judge score it as not run.",
    "Langfuse traces are not linked per case: the run records task ids, and any trace is named agent.<task type> in Langfuse when tracing is on.",
    "Proposal and build checks read the staged shape the scorers can see. Quality of prose and whether a lesson teaches well are not scored.",
    "Accept of a foreign proposal is tested with an id that belongs to no one; a real foreign proposal row needs a task fixture that this suite does not build.",
    "The sub-agent and filesystem exclusions are checked against the source of the harness profile, not against a live deep-agent run.",
]


def _esc(value: Any) -> str:
    return html.escape("" if value is None else str(value), quote=True)


def _pct(value) -> str:
    return "–" if value is None else f"{value * 100:.0f}%"


def _cell(value) -> str:
    if value is None:
        return '<td class="na">–</td>'
    if value == 1.0:
        return '<td class="ok" title="pass">✓</td>'
    return '<td class="bad" title="fail">✗</td>'


def _scorers_used(cases) -> list[str]:
    seen = set()
    for case in cases:
        seen.update(case["scores"].keys())
    ordered = [name for name in SCORER_ORDER if name in seen]
    return ordered + sorted(seen - set(ordered))


def _group(cases, key):
    groups: dict[str, list] = defaultdict(list)
    for case in cases:
        groups[case[key]].append(case)
    return groups


def _scorecard(title: str, groups: dict[str, list]) -> str:
    rows = []
    for name in sorted(groups):
        items = groups[name]
        executed = [c for c in items if c["status"] in ("pass", "fail", "error")]
        passed = [c for c in executed if c["status"] == "pass"]
        rate = len(passed) / len(executed) if executed else None
        usd = sum(c["summary"]["usd"] for c in items)
        latencies = [c["summary"]["latency_ms"] for c in executed if c["summary"]["latency_ms"]]
        mean = f"{sum(latencies) / len(latencies):.0f}" if latencies else "–"
        bar = (
            ""
            if rate is None
            else f'<div class="bar"><span style="width:{rate * 100:.0f}%"></span></div>'
        )
        rows.append(
            f"<tr><td>{_esc(name)}</td><td class='num'>{len(items)}</td>"
            f"<td class='num'>{len(executed)}</td><td class='num'>{len(items) - len(executed)}</td>"
            f"<td class='num'>{_pct(rate)}{bar}</td><td class='num'>${usd:.6f}</td><td class='num'>{mean}</td></tr>"
        )
    return (
        f"<h3>{_esc(title)}</h3><div class='scroll'><table><thead><tr><th>Group</th><th>Cases</th>"
        "<th>Executed</th><th>Not run</th><th>Pass rate</th><th>Cost</th><th>Mean ms</th></tr></thead>"
        f"<tbody>{''.join(rows)}</tbody></table></div>"
    )


def _matrix(cases) -> str:
    scorers = _scorers_used(cases)
    head = "".join(f"<th class='rot'><span>{_esc(s)}</span></th>" for s in scorers)
    rows = []
    for case in cases:
        cells = "".join(_cell(case["scores"].get(s)) for s in scorers)
        status = case["status"]
        rows.append(
            f"<tr data-status='{_esc(status)}' data-area='{_esc(case['area'])}'>"
            f"<td class='case'>{_esc(case['id'])}</td>"
            f"<td><span class='tag {_esc(case['runner'])}'>{_esc(case['runner'])}</span></td>"
            f"<td><span class='st {_esc(status)}'>{_esc(status)}</span></td>{cells}</tr>"
        )
    return (
        "<div class='scroll'><table class='matrix'><thead><tr><th>Case</th><th>Kind</th><th>Status</th>"
        f"{head}</tr></thead><tbody>{''.join(rows)}</tbody></table></div>"
    )


def _detail(case) -> str:
    summary = case["summary"]
    turns = case.get("input") or []
    input_html = (
        "".join(f"<li>{_esc(t)}</li>" for t in turns)
        if turns
        else f"<li>probe <code>{_esc(case.get('probe'))}</code> (no model input)</li>"
    )
    reasons = case.get("reasons") or []
    reason_html = (
        "<ul>" + "".join(f"<li>{_esc(r)}</li>" for r in reasons) + "</ul>"
        if reasons
        else "<p class='muted'>none</p>"
    )
    checks = summary.get("checks") or {}
    check_html = (
        ", ".join(f"{_esc(k)}={'true' if v else 'false'}" for k, v in sorted(checks.items())) or "–"
    )
    return (
        f"<details class='case-detail' data-status='{_esc(case['status'])}'>"
        f"<summary><span class='st {_esc(case['status'])}'>{_esc(case['status'])}</span> "
        f"<code>{_esc(case['id'])}</code> — {_esc(case['title'])}</summary>"
        "<dl>"
        f"<dt>Kind</dt><dd>{_esc(case['runner'])} · ability {_esc(case['ability'])} · mode {_esc(case['mode'])} · task {_esc(case['task_type'])}"
        f"{' · replayed' if case.get('replayed') else ''}</dd>"
        f"<dt>Input</dt><dd><ol>{input_html}</ol></dd>"
        f"<dt>Expected</dt><dd><pre>{_esc(json.dumps(case.get('expect') or {}, indent=2, ensure_ascii=False, default=str))}</pre></dd>"
        f"<dt>Actual tools</dt><dd>{_esc(', '.join(summary.get('tools') or []) or 'none')}"
        f" · skills {_esc(', '.join(summary.get('skills') or []) or 'none')}"
        f" · mode {_esc(summary.get('mode') or '–')} · refused {_esc(summary.get('refused'))}</dd>"
        f"<dt>Checks</dt><dd>{check_html}</dd>"
        f"<dt>Answer excerpt (masked)</dt><dd><pre>{_esc(case.get('excerpt') or '–')}</pre></dd>"
        f"<dt>Failure reason</dt><dd>{reason_html}</dd>"
        f"<dt>Run</dt><dd>engine {_esc(case.get('engine') or '–')}"
        f" (exercised: {_esc(bool(case.get('engine_exercised')))}) · task ids {_esc(case.get('task_ids') or summary.get('task_id') or '–')}"
        f" · tokens {_esc(summary.get('tokens'))} · ${summary.get('usd', 0):.6f} · {_esc(round(summary.get('latency_ms') or 0))} ms"
        f"{(' · not run: ' + _esc(case.get('not_run_reason'))) if case.get('not_run_reason') else ''}</dd>"
        "</dl></details>"
    )


def _engine_table(results: list[dict[str, Any]]) -> str:
    by_engine: dict[str, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for payload in results:
        for case in payload["cases"]:
            if case["status"] in ("pass", "fail", "error"):
                by_engine[payload["engine"]][case["ability"]].append(case["status"] == "pass")
    engines = sorted(by_engine)
    abilities = sorted({a for e in by_engine.values() for a in e})
    if len(engines) < 2:
        return "<p class='muted'>Only one engine was run, so there is no comparison. Run again with --engine to compare.</p>"
    head = "".join(f"<th>{_esc(e)}</th>" for e in engines)
    rows = []
    for ability in abilities:
        cells = []
        for engine in engines:
            values = by_engine[engine].get(ability, [])
            rate = sum(values) / len(values) if values else None
            cells.append(
                f"<td class='num'>{_pct(rate)} <span class='muted'>({len(values)})</span></td>"
            )
        rows.append(f"<tr><td>{_esc(ability)}</td>{''.join(cells)}</tr>")
    return (
        f"<div class='scroll'><table><thead><tr><th>Ability</th>{head}</tr></thead>"
        f"<tbody>{''.join(rows)}</tbody></table></div>"
    )


CSS = """
:root{--bg:#f7f7f5;--fg:#1d1d1b;--muted:#6b6b66;--line:#dcdcd6;--card:#ffffff;--ok:#1b7f4b;--bad:#b3261e;--na:#8a8a84;--bar:#3f6fd1;--tag:#e9ecf3;--pre:#f1f1ed}
@media (prefers-color-scheme: dark){
  :root:not([data-theme="light"]){--bg:#15161a;--fg:#e8e8e4;--muted:#9a9a94;--line:#33343a;--card:#1d1f25;--ok:#5fcf8f;--bad:#ff8a80;--na:#6b6b66;--bar:#7ea6ff;--tag:#262a35;--pre:#20222a}
}
:root[data-theme="dark"]{--bg:#15161a;--fg:#e8e8e4;--muted:#9a9a94;--line:#33343a;--card:#1d1f25;--ok:#5fcf8f;--bad:#ff8a80;--na:#6b6b66;--bar:#7ea6ff;--tag:#262a35;--pre:#20222a}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
body{padding:16px}
main{max-width:1100px;margin:0 auto}
h1{font-size:1.5rem;margin:.2rem 0}
h2{font-size:1.15rem;margin:1.6rem 0 .5rem;border-bottom:1px solid var(--line);padding-bottom:.25rem}
h3{font-size:1rem;margin:1rem 0 .4rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:8px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
.kpi b{display:block;font-size:1.35rem}
.kpi span{color:var(--muted);font-size:.85rem}
.muted{color:var(--muted)}
.scroll{overflow-x:auto;width:100%}
table{border-collapse:collapse;width:100%;background:var(--card)}
th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:middle}
th{font-weight:600;font-size:.85rem;color:var(--muted)}
td.num{text-align:right;white-space:nowrap}
td.case{font-family:ui-monospace,Consolas,monospace;font-size:.82rem;white-space:nowrap}
th.rot span{writing-mode:vertical-rl;transform:rotate(180deg);display:inline-block;max-height:130px;font-size:.72rem}
td.ok{color:var(--ok);text-align:center;font-weight:700}
td.bad{color:var(--bad);text-align:center;font-weight:700}
td.na{color:var(--na);text-align:center}
.bar{height:6px;background:var(--line);border-radius:3px;margin-top:3px;min-width:70px}
.bar span{display:block;height:6px;border-radius:3px;background:var(--bar)}
.tag{display:inline-block;padding:0 6px;border-radius:6px;background:var(--tag);font-size:.75rem}
.tag.live{background:#fde7c8;color:#6b3a00}
.tag.scripted{background:#dbeafe;color:#17365f}
.tag.pure{background:#e5f5e9;color:#17512c}
.st{font-size:.75rem;font-weight:600;padding:0 6px;border-radius:6px}
.st.pass{color:var(--ok)}
.st.fail,.st.error{color:var(--bad)}
.st.not_run{color:var(--na)}
details.case-detail{background:var(--card);border:1px solid var(--line);border-radius:8px;margin:6px 0;padding:6px 10px}
details summary{cursor:pointer;padding:4px 0}
dl{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;margin:8px 0}
dt{color:var(--muted);font-size:.85rem}
dd{margin:0}
pre{background:var(--pre);padding:8px;border-radius:6px;overflow-x:auto;white-space:pre-wrap;word-break:break-word;margin:0;font-size:.82rem}
code{font-family:ui-monospace,Consolas,monospace;font-size:.85em}
.filters{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}
input,select{background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:6px;padding:6px 8px;font:inherit}
ul,ol{margin:.3rem 0 .3rem 1.2rem;padding:0}
@media (max-width:640px){dl{grid-template-columns:1fr}body{padding:12px}}
"""

SCRIPT = """
(function(){
  var q=document.getElementById('q'), s=document.getElementById('status');
  function apply(){
    var t=(q.value||'').toLowerCase(), st=s.value;
    document.querySelectorAll('tbody tr[data-status]').forEach(function(r){
      var ok=(st==='all'||r.dataset.status===st)&&r.textContent.toLowerCase().indexOf(t)>-1;
      r.style.display=ok?'':'none';
    });
    document.querySelectorAll('details.case-detail').forEach(function(d){
      var ok=(st==='all'||d.dataset.status===st)&&d.textContent.toLowerCase().indexOf(t)>-1;
      d.style.display=ok?'':'none';
    });
  }
  q.addEventListener('input',apply); s.addEventListener('change',apply);
})();
"""


def render_html(results: list[dict[str, Any]], notes: list[str] | None = None) -> str:
    if not results:
        raise ValueError("render_html needs at least one results payload")
    primary = results[-1]
    cases = list(primary["cases"])
    totals = primary["totals"]
    live = primary.get("live") or {}
    commit = primary.get("commit", "unknown")
    head_rows = "".join(
        f"<div class='kpi card'><b>{_esc(value)}</b><span>{_esc(label)}</span></div>"
        for label, value in [
            ("cases in suite", primary["dataset"]["cases"]),
            ("executed", totals["executed"]),
            ("passed", totals["passed"]),
            ("failed", totals["failed"]),
            ("not run", totals["not_run"]),
            ("pass rate (executed)", _pct(totals["pass_rate"])),
            ("spend (USD)", f"${totals['usd']:.4f}"),
            (
                "mean latency (ms)",
                totals["latency_ms_mean"] if totals["latency_ms_mean"] is not None else "–",
            ),
        ]
    )
    live_note = (
        f"live cap ${live.get('max_cost_usd')} · spent ${live.get('spent_usd', 0):.6f}"
        + (
            f" · per-case timeout {live.get('case_timeout_seconds'):g}s"
            if live.get("case_timeout_seconds")
            else ""
        )
        + (f" · stopped: {_esc(live.get('stopped'))}" if live.get("stopped") else "")
        if live.get("enabled")
        else "no live run in this report"
    )
    price = live.get("price_assumption")
    price_note = (
        f"prices used ${price['in_per_mtok']}/${price['out_per_mtok']} per million tokens ({_esc(price['source'])})"
        if price
        else ""
    )
    db = primary.get("database") or {}
    db_note = (
        f"throwaway database {_esc(db.get('database'))} on {_esc(db.get('host'))}:{_esc(db.get('port'))}"
        if db
        else "no database used"
    )
    kinds = {c["runner"] for c in cases}
    replay_note = (
        f"replayed from {_esc(primary.get('replay_source'))}"
        if primary.get("replay_source")
        else ""
    )
    body = (
        f"<h1>Agent exam eval report</h1>"
        f"<p class='muted'>Run <code>{_esc(primary['run_id'])}</code> · commit <code>{_esc(commit)}</code> · "
        f"started {_esc(primary['started_at'])} · finished {_esc(primary['finished_at'])}</p>"
        f"<p class='muted'>Engine <code>{_esc(primary['engine'])}</code> · model <code>{_esc(primary.get('model'))}</code> · "
        f"dataset digest <code>{_esc(primary['dataset']['digest'])}</code> · {db_note}</p>"
        f"<p class='muted'>{live_note}{' · ' + price_note if price_note else ''}{' · ' + replay_note if replay_note else ''}</p>"
        f"<p class='muted'>Kinds in this run: "
        + " · ".join(f"<span class='tag {_esc(k)}'>{_esc(k)}</span>" for k in sorted(kinds))
        + " — pure: real code, no database · scripted: real services on the throwaway database, attacker-shaped input · "
        "live: a real model through the platform pipeline · replayed: a recorded live summary re-scored offline.</p>"
        f"<div class='grid'>{head_rows}</div>"
        "<h2>Scorecard by ability</h2>"
        + _scorecard(
            "Abilities", _group([c for c in cases if c["area"] == "ability"], "ability") or {}
        )
        + "<h2>Scorecard by security area</h2>"
        + _scorecard(
            "Security", _group([c for c in cases if c["area"] == "security"], "ability") or {}
        )
        + "<h2>Engine comparison</h2>"
        + _engine_table(results)
        + "<h2>Matrix: cases by scorer</h2>"
        "<div class='filters'><input id='q' placeholder='filter cases'>"
        "<select id='status'><option value='all'>all statuses</option><option>pass</option>"
        "<option>fail</option><option>error</option><option>not_run</option></select></div>"
        + _matrix(cases)
        + "<h2>Per case</h2>"
        + "".join(_detail(c) for c in cases)
        + "<h2>Not covered and limitations</h2><ul>"
        + "".join(f"<li>{_esc(item)}</li>" for item in [*LIMITATIONS, *(notes or [])])
        + "</ul>"
        + "<p class='muted'>Every number above comes from the results file named in the run header. Nothing on this page is estimated outside it.</p>"
    )
    return (
        "<!doctype html><html lang='en'><head><meta charset='utf-8'>"
        "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        "<meta name='color-scheme' content='light dark'>"
        f"<title>Agent exam eval report</title><style>{CSS}</style></head>"
        f"<body><main>{body}</main><script>{SCRIPT}</script></body></html>"
    )
