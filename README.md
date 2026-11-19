# MyTutorOS

Master hub for the MyTutorOS product. It coordinates three independent service
repositories, the master Context Rail portfolio store, and the retired monolith that stays
deployable until the `monolith-final` cutover.

## Layout

```text
my-tutor-os/
├─ mytutoros-api/        # BE repository: own git history and context-rail store
├─ mytutoros-agent/      # Agent repository: own git history and context-rail store
├─ mytutoros-web/        # FE repository: own git history and context-rail store
├─ context-rail/         # master portfolio store (active)
├─ docs/                 # blueprint, contracts, portfolio, operations, implementation
│  ├─ blueprint/         # product, UX, architecture and roadmap documents
│  ├─ contracts/         # BE and Agent API contracts
│  ├─ portfolio/         # master portfolio records and published BE OpenAPI
│  ├─ operations/        # deployment and integration runbooks
│  ├─ implementation/    # engineering contracts, ownership and validation records
│  ├─ superpowers/       # dated design specs, plans and status records
│  ├─ design/            # mockups and screenshots
│  └─ reference/         # refs, schemas, examples, diagrams and templates
├─ monolith/             # the retired product stack, kept deployable until cutover
│  ├─ application/       # monolith source
│  ├─ deploy/            # monolith Compose stack, Caddy and deploy scripts
│  ├─ runtime/           # local dev tooling and service helpers
│  └─ data/              # local monolith data (git-ignored)
├─ archive/              # historical stores and retired design records
│  ├─ context-rail-basic/
│  ├─ domain-ui-plan/
│  └─ handoffs/
└─ .agents/ .github/     # project skills and hub CI
```

## Start here

- Release path: [`docs/blueprint/18_ROADMAP_TO_REAL_USERS.md`](docs/blueprint/18_ROADMAP_TO_REAL_USERS.md)
- Product thesis: [`docs/blueprint/PROJECT_CHARTER.md`](docs/blueprint/PROJECT_CHARTER.md)
- Portfolio state: [`docs/portfolio/README.md`](docs/portfolio/README.md)
- Master store: `rail overview`
- Child work: run `rail overview` inside each child repository.

## Working rules

- The three child repositories are separate Git repositories with their own branches,
  tests and `context-rail/` stores. The hub ignores their working trees; inspect them from
  inside each child.
- Cross-repository truth lives in the child stores and the master `store` Checks, not in
  chat.
- The master store keeps the portfolio picture and the cutover release. The old basic store
  is read-only at `archive/context-rail-basic/`.
- Tagging, merging, pushing and deploying remain human-controlled.

## Monolith

`monolith/application/` is the original product implementation. It stays runnable and
deployable until the owner creates the `monolith-final` tag and the three-service cutover
passes. Its deploy stack is `monolith/deploy/`; local helpers and ignored state live in
`monolith/runtime/` and `monolith/data/`.

The blueprint is not legal advice. Before distributing a commercial fork, pin the exact
upstream commit you fork, preserve the upstream license and notices, and audit all
dependencies, bundled assets, model-provider terms and trademarks.
