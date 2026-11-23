"""Command line entry point for the agent eval suite.

    python -m mytutoros.platform.agent.evals.run --cases evals --dry-run
    python -m mytutoros.platform.agent.evals.run --cases evals --replay results.json

Scoring is replay-based on purpose. A live run needs a provider key and a database, so it is
recorded once (the same ``{version, cases}`` shape :func:`load_replay` reads) and replayed here:
the suite stays runnable on a laptop, in CI and at a launch review without an account. Pass
``--langfuse`` to mirror the scores into a dataset run; without it, nothing leaves the process.
"""

import argparse
from pathlib import Path
import sys

from ..tracing import TraceConfig
from .cases import CaseFormatError, load_case_dir, load_cases
from .langfuse_dataset import DatasetRunError, LangfuseDatasets
from .report import write_report
from .runner import load_replay, replay_executor, run_cases


def _parser():
    parser = argparse.ArgumentParser(prog="agent-evals", description=__doc__)
    parser.add_argument(
        "--cases",
        action="append",
        default=None,
        metavar="PATH",
        help="a case file or a directory of them; repeatable (default: evals/)",
    )
    parser.add_argument("--replay", metavar="PATH", help="recorded outcomes to score")
    parser.add_argument("--output", default="output/evals", metavar="DIR")
    parser.add_argument("--provider", default="replay", metavar="NAME")
    parser.add_argument("--model", default="replay", metavar="NAME")
    parser.add_argument("--run-id", default=None)
    parser.add_argument("--dataset", default="mytutoros-agent", metavar="NAME")
    parser.add_argument("--langfuse", action="store_true", help="mirror scores to a dataset run")
    parser.add_argument("--dry-run", action="store_true", help="list the cases; execute nothing")
    return parser


def _load(paths):
    cases = []
    for path in paths or [Path("evals")]:
        target = Path(path)
        cases.extend(load_case_dir(target) if target.is_dir() else load_cases(target))
    return cases


def main(argv=None) -> int:
    args = _parser().parse_args(argv)
    try:
        cases = _load(args.cases)
    except CaseFormatError as error:
        print(f"case file refused: {error}", file=sys.stderr)
        return 2
    if args.dry_run:
        print(f"{len(cases)} cases from {', '.join(args.cases or ['evals'])}")
        for case in cases:
            print(f"  {case.id}  [{case.mode}]  tools={list(case.tools)}  refuse={case.refuse}")
        return 0
    if not args.replay:
        print(
            "refused: no recorder given. Pass --replay PATH, or --dry-run to validate the cases.",
            file=sys.stderr,
        )
        return 2
    try:
        report = run_cases(
            cases,
            replay_executor(load_replay(args.replay)),
            provider=args.provider,
            model=args.model,
            run_id=args.run_id,
        )
    except CaseFormatError as error:
        print(f"replay refused: {error}", file=sys.stderr)
        return 2
    json_path, md_path = write_report(report, args.output)
    summary = report.summary()
    print(
        f"{summary['passed']}/{summary['cases']} passed "
        f"(${summary['total_usd']:.4f}, {summary['total_tokens']} tokens)"
    )
    print(f"report: {json_path}")
    print(f"report: {md_path}")
    if not args.langfuse:
        return 0 if summary["failed"] == 0 else 1
    try:
        datasets = LangfuseDatasets(TraceConfig.from_environment())
        datasets.ensure_dataset(args.dataset)
        items = datasets.upsert_items(args.dataset, cases)
        sent = datasets.record_run(
            dataset=args.dataset, run_name=report.run_id, report=report, items=items
        )
    except DatasetRunError as error:
        print(f"langfuse skipped: {error}", file=sys.stderr)
        return 1
    print(f"langfuse: {sent} dataset items scored in {args.dataset}")
    return 0 if summary["failed"] == 0 else 1


if __name__ == "__main__":  # pragma: no cover - exercised through main()
    raise SystemExit(main())
