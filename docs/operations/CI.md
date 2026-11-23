# CI: running the workflows

All GitHub Actions workflows in this repository are **manual-only**. They declare
`workflow_dispatch` as their sole trigger, so nothing runs on push, pull request,
schedule or release. A green check on a PR no longer appears on its own: run CI yourself
before merging.

## Run a workflow

- **UI:** Actions tab > pick the workflow (e.g. `CI`) > **Run workflow** > choose the branch or tag > **Run workflow**.
- **CLI:**

  ```sh
  gh workflow run ci.yml --ref <branch>
  gh run list --workflow ci.yml --limit 5
  gh run watch            # follow the latest run
  ```

## Workflows

| File | Jobs | Notes |
| --- | --- | --- |
| `.github/workflows/ci.yml` | `backend`, `rail`, `web`, `images` | The `images` job (release image builds) runs on manual dispatch or when the selected ref is a tag. |
| `.github/workflows/dependency-audit.yml` | `python-audit`, `npm-audit` | Advisory scanning for the Python requirement trees and the two npm packages. Accepted advisories live in `.github/audit/`; anything else fails the job. |
| `.github/workflows/image-vulnerability-scan.yml` | `scan-api-image` | Builds the production API image and scans it with Trivy (report-only, SARIF artifact). |

```sh
gh workflow run dependency-audit.yml --ref <branch>
gh workflow run image-vulnerability-scan.yml --ref <branch>
```


Workflows under `monolith/application/.github/workflows/` are not read by GitHub (it only
reads the repository-root `.github/workflows/`), so they never run and are unchanged.
