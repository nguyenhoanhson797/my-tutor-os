# Own-account backend terms review (0.0.8)

**Status:** research complete; no product code, no PR, design doc 81 unchanged.
**Date:** 2026-11-30 (all pages fetched this day; quotes are verbatim from the live pages).
**Author:** Vera, Trust & Safety.
**Question:** can a third-party desktop app drive a user's own consumer subscription through the vendor's official CLI or ACP, and under which terms?
**Backends:** Anthropic Claude Code, OpenAI Codex, Google Antigravity (`agy`), opencode.

This is a terms/product-rule record, not legal advice. The owner and counsel still own the
legal sign-off, the Commercial Terms acceptance and any jurisdiction-specific question.

## Bottom line

| Backend | Verdict | Ship default-on in 0.0.8? | One-line reason |
| --- | --- | --- | --- |
| Anthropic Claude Code | **ALLOWED WITH CONDITIONS** | Yes, after the owner accepts Anthropic's Commercial Terms | Anthropic expressly allows running the unmodified Claude Code binary in a product when the end user signs in with their own plan and the product does not collect, store or intermediate the token. |
| OpenAI Codex | **ALLOWED WITH CONDITIONS** | Only after OpenAI confirms Sign in with ChatGPT eligibility; otherwise default-off | OpenAI documents third-party apps driving Codex app-server with the user's ChatGPT plan, but the app must obtain OpenAI's confirmation for plan usage and must keep usage user-local, unpooled and with no charge for plan usage. |
| Google Antigravity (`agy`) | **NOT ALLOWED** | No | The Additional Terms and FAQ prohibit third-party software/harnesses on consumer OAuth; Google's maintainer permits only a human-driven interactive ACP client, not an agent harness like the tutor. |
| opencode | **ALLOWED WITH CONDITIONS** | Yes, with a per-provider guard | OpenCode is MIT software and OpenCode Go explicitly allows other coding agents; the upstream account rules (Claude via Claude Agent, ChatGPT via Sign in with ChatGPT) still govern each model. |

**Decision for 0.0.8:** two backends can ship default-on once the named owner actions are
done (Claude: Commercial Terms acceptance; opencode: per-provider guard); Codex waits for
OpenAI onboarding; Antigravity must be removed from the consumer default set and may return
only as a Gemini API-key / Google Cloud backend.

## How to read the verdicts

- **ALLOWED** — the vendor's current published terms expressly permit the use with no material condition.
- **ALLOWED WITH CONDITIONS** — the vendor permits it only if the product satisfies named conditions; the conditions are the product rule below.
- **UNCLEAR** — the published text points both ways and no vendor statement resolves it.
- **NOT ALLOWED** — the vendor's terms or an authoritative vendor statement prohibit it for this product shape.

No page was unreachable. `opencode.ai/legal/terms` returns 404; the canonical page is
`opencode.ai/legal/terms-of-service`. Where a general clause and a specific vendor document
point different ways, this record reads the specific document as the permission for that
flow; counsel should confirm that reading before launch.

---

## 1. Anthropic Claude Code — ALLOWED WITH CONDITIONS

### What the current pages say

**Claude Code Legal and compliance** (accessed 2026-11-30,
<https://code.claude.com/docs/en/legal-and-compliance>):

> "Unless we've mutually agreed otherwise, preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial Terms of Service and complying with the conditions below:"

> "The Claude Code binary must not be modified. Claude Code must be installed and run as published by Anthropic, and customers may not remove, disable, or restrict any authentication method built into it (including methods that permit signing in with a Claude account or the user's own API key)."

> "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf. Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential (Amazon Bedrock, Google Cloud's Agent Platform, Microsoft Foundry). That usage is billed directly to the end user under their own agreement with Anthropic or, for third-party inference providers, with the applicable provider."

> "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow."

> "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code as described under *Can customers offer Claude Code in their products?* above."

**Anthropic Consumer Terms**, effective 2025-10-08
(<https://www.anthropic.com/legal/consumer-terms>), section 3:

> "You may not access or use, or help another person to access or use, our Services in the following ways: … 2. To develop any products or services that compete with our Services, including to develop or train any artificial intelligence or machine learning algorithms or models or resell the Services. … 7. Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise."

**Anthropic Commercial Terms**, effective 2025-06-17
(<https://www.anthropic.com/legal/commercial-terms>), D.4:

> "Customer may not and must not attempt to (a) access the Services to build a competing product or service, including to train competing AI models or resell the Services except as expressly approved by Anthropic …"

### The four questions

1. **Programmatic/automated use of the subscription through the official CLI — permitted, restricted or silent?**
   Permitted with conditions. The Consumer Terms ban automated/non-human access except
   "where we otherwise explicitly permit it" (section 3.7), and the Claude Code legal page
   explicitly permits running Claude Code in a product when the end user signs in to the
   unmodified binary with their own subscription. It is not silent.
2. **May a third-party product be the client that starts the session and reads output?**
   Yes, under the "Can customers offer Claude Code in their products?" conditions. The
   product may start the installed binary; the user must authenticate through Anthropic's
   own flow. The product may not offer Claude.ai login itself or route requests through
   the user's plan credentials "on behalf of" the user.
3. **Resale, redistribution, or serving other people's requests?**
   No. The product may not pay for, resell or intermediate Claude usage; each end user must
   authenticate with their own credentials and be billed directly. The binary must not be
   modified and its built-in authentication must not be disabled or restricted. The
   Commercial Terms also bar reselling the Services except with Anthropic's express approval.
4. **Not applicable (Antigravity-specific).**

### Product rule

Ship the Claude backend only as a launcher for the user's **already-installed, unmodified
`claude` binary** (interactive or `claude -p`). MyTutorOS must:

- not embed the Claude Agent SDK or call Anthropic with the user's OAuth token;
- not read, copy, log, store or proxy `~/.claude` credentials or any Claude.ai session token;
- let `claude auth login` complete in Anthropic's own flow, showing only the URL/device code
  the CLI itself prints;
- not pay for, resell or intermediate Claude usage, and not pool accounts;
- accept Anthropic's Commercial Terms as the product entity before shipping;
- disclose: "Runs Claude Code on this computer with your own Claude sign-in; usage counts
  against your Claude plan. MyTutorOS never sees or stores your token."

If the binary is missing, too old or signed out, stop and hand off to Claude Code's own
login/update path. Do not ask the user to paste a token into MyTutorOS. This is the pattern
OpenCode now uses for its Claude Agent provider (it runs the user's installed Claude Code;
"Claude Code calls the model, and OpenCode does everything else" —
<https://opencode.ai/docs/claude-agent>), which is useful corroboration but not an Anthropic
statement.

**Residual risk:** Claude Code is a coding tool; using it as a general tutor is not a use
Anthropic specifically describes. The terms govern the binary, not the subject matter, but
the owner should treat "tutor prompts through a coding CLI" as a product-fit question and
watch usage limits. This does not change the verdict.

---

## 2. OpenAI Codex — ALLOWED WITH CONDITIONS

### What the current pages say

**OpenAI Terms of Use**, effective 2026-01-01
(<https://openai.com/policies/terms-of-use/>):

> "You may not use our Services for any illegal, harmful, or abusive activity. For example, you may not: … Modify, copy, lease, sell or distribute any of our Services. … Automatically or programmatically extract data or Output."

**Sign in with ChatGPT — open-source overview** (accessed 2026-11-30,
<https://developers.openai.com/siwc/token-sharing-open-source>):

> "ChatGPT plan usage is an optional capability within Sign in with ChatGPT. In addition to identity scopes, your open-source app can request permission to use the user's ChatGPT plan for eligible Responses API requests. This does not grant access to their ChatGPT conversations or other account context."

> "If you're interested in offering it in a paid or remotely hosted app, complete the interest form."

**Codex app-server** (accessed 2026-11-30,
<https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server>):

> "If your app uses Codex app-server, configure it to send inference requests to the Responses API using an OAuth access token authorized for the user's ChatGPT plan."

> "Pass the OAuth access token to the child process. After exchanging the authorization code, read the token response's `access_token` field. Set `ACCESS_TOKEN` in the app-server child process's environment to that value."

> "Drive the conversation over stdin/stdout. Send newline-delimited JSON messages."

**Sign in with ChatGPT Terms**, effective 2026-11-04
(<https://openai.com/policies/sign-in-with-chatgpt-terms/>), section 1 and 3.1:

> "Any persistent storage of Authentication Tokens must be local and under the user's control, not in a remote or managed environment."

> "You must not enable or encourage: Creating multiple accounts, splitting usage, rotating accounts, or otherwise bypassing usage limits. Pooling, transferring, reselling, gifting, or sharing ChatGPT plan usage or Authentication Tokens, except for token handling expressly permitted by these Terms. Using one user's subscription to fulfill another user's requests."

> "**User control.** Requests must originate from the user's local runtime or a remote runtime only that user controls. **User authorization.** Requests must be for the authenticated user and arise from their activity or expressly authorized automations or background processes. Obtain express consent before background use. Another user's activity must not trigger requests to the authenticated user's account. **Connected application only.** Use the user's plan only for the application they connected. Do not provide general-purpose API access for other tools or unrelated requests. **No charge.** Users must be able to use their ChatGPT plan through SIWC without paying you or upgrading to a paid version of your application."

**Sign in with ChatGPT — UI/UX guidelines** (accessed 2026-11-30,
<https://developers.openai.com/siwc/ui-ux-guidelines>):

> "Show a welcome modal only the first time a user signs in to your app with ChatGPT plan usage enabled. Do not show it again on later sign-ins. Explain that eligible AI requests in your app will use their ChatGPT plan and that they can manage usage in ChatGPT settings."

> "When requests use the user's ChatGPT plan, display **Using ChatGPT plan** near the composer or model selector. Include a **Manage usage** link to ChatGPT usage settings, where users can review usage and adjust limits."

> "**Your app must clearly show which of its plans support ChatGPT plan usage.** Make this information visible on your pricing or plan-comparison page."

**Sign in with ChatGPT — Request a client ID** (accessed 2026-11-30,
<https://developers.openai.com/siwc/request-client-id>):

> "Sign in with ChatGPT is currently offered to a select group of commercial partners. To join the waitlist, complete the Sign in with ChatGPT interest form."

**Codex authentication** (accessed 2026-11-30,
<https://developers.openai.com/codex/auth>):

> "Codex supports two ways for a person to sign in when using OpenAI models: 'Sign in with ChatGPT for subscription access' and 'Sign in with an API key for usage-based access.'"

> "Codex caches login details locally in a plaintext file at `~/.codex/auth.json` or in your OS-specific credential store. … If you use file-based storage, treat `~/.codex/auth.json` like a password: it contains access tokens."

**Codex open source** (accessed 2026-11-30, <https://developers.openai.com/codex/open-source>):
Codex CLI, Codex SDK and Codex App Server are open-source components; the CLI licence is
Apache-2.0 (<https://github.com/openai/codex/blob/main/LICENSE>).

### The four questions

1. **Programmatic/automated use of the subscription through the official CLI/App Server — permitted, restricted or silent?**
   Permitted with conditions through the documented Sign in with ChatGPT + Codex app-server
   path; the general ToS's "automatically or programmatically extract data or Output" clause
   is not the governing rule for a use OpenAI specifically documents. `codex exec` is also
   documented for scripts and CI. It is not silent.
2. **May a third-party product be the client that starts the session and reads output?**
   Yes. The SIWC documentation is written for exactly that: an app obtains the user's
   ChatGPT-plan OAuth token, starts `codex app-server`, drives it over stdin/stdout and reads
   the streamed events. The app must have OpenAI's permission for ChatGPT plan usage; the
   docs say an open-source app can request it, and the paid/remote path uses the interest form.
3. **Resale, redistribution, or serving other people's requests?**
   No pooling, transferring, reselling, gifting or sharing plan usage or tokens; no using one
   user's subscription for another user's requests; no account rotation or splitting; tokens
   stored locally under the user's control; the app may not provide general-purpose API
   access for other tools or unrelated requests. Paid or remotely hosted apps need OpenAI's
   interest-form approval.
4. **Not applicable (Antigravity-specific).**

### Product rule

Ship the Codex backend only as a **local, per-user** backend:

- Shippable path: obtain OpenAI's confirmation for ChatGPT plan usage and use the documented
  `codex app-server` flow, with the user's own ChatGPT account and a stable per-install host
  ID. Store the SIWC token only locally under the user's control (OS keychain or equivalent),
  never in MyTutorOS's database, logs, installer or a remote service.
- A local CLI-reuse mode (spawn the unmodified Apache-2.0 CLI, reuse the user's existing
  Codex login, never read or copy `~/.codex/auth.json` or the OS credential store) is a
  development/local convenience, not a substitute for SIWC approval. Keep it default-off in
  a shipped product until OpenAI confirms that path for a third-party app.
- No pooling, account rotation, sharing, resale or using one user's plan for another user.
- Do not paywall plan usage: users must be able to use their ChatGPT plan without paying
  MyTutorOS or upgrading. If MyTutorOS is paid or remotely hosted, do not ship this path
  without OpenAI's written approval through the interest form.
- Disclose, following OpenAI's UI/UX guidelines: a first-sign-in "You're using your ChatGPT
  plan" notice; "Using ChatGPT plan" near the composer/model selector with a "Manage usage"
  link to ChatGPT usage settings; a usage-limit state whose primary action is "Manage usage";
  and a pricing page that says which plans support ChatGPT-plan usage.
- If OpenAI has not confirmed plan usage, keep the backend default-off; do not invent a
  client ID or reuse another app's.

**Design consequence:** doc 81's "never store the subscription token" is correct for Claude
and Antigravity, but OpenAI's SIWC path expects the app to hold the OAuth access token and
pass it to app-server. The hard requirement should become: "never store a subscription token
in MyTutorOS's backend, database, logs or installer; where the vendor's own flow requires a
local token (OpenAI SIWC), store it only in the OS credential store on the user's machine,
under the user's control." The acceptance test ("no token in database, logs or installer")
still holds.

---

## 3. Google Antigravity (`agy`) — NOT ALLOWED

### What the current pages say

**Google Antigravity Additional Terms of Service** (accessed 2026-11-30,
<https://antigravity.google/terms>), section 6:

> "You must not abuse, harm, interfere with, or disrupt the Service. This includes, but is not limited to, using the Service in connection with products not provided by us. Using third party software, tools, or services to access the Service (e.g. using OpenClaw with Antigravity OAuth) is a breach of this Agreement. Such actions may be grounds for suspension or termination of your Antigravity and/or Gemini CLI accounts."

**Antigravity FAQ** (accessed 2026-11-30, <https://antigravity.google/docs/faq>):

> "Using third-party software, tools, or services to access Antigravity is a violation of our Terms of Service and severely degrades the experience for legitimate product users. Such actions can result in suspension or termination of your account. To use a third-party coding agent with Gemini, we recommend using a Gemini Enterprise or Google AI Studio API key."

> "Antigravity CLI headless mode (`agy -p`) is intended for direct scripting and CI workflows. Wrapping `agy` inside third-party coding agents or applications, or automating account rotation, is not supported under consumer plans."

**Antigravity ACP docs** (accessed 2026-11-30,
<https://antigravity.google/docs/ide/extensions/acp>):

> "Use Antigravity in any editor that supports the Agent Client Protocol (ACP). Antigravity CLI includes an ACP server, `agy acp`, so any editor can run it and chat with the agent in its own panel."

> "Every client except Android Studio registers the same command: `agy` with the single argument `acp`."

**The actual state of the open question:** Google Antigravity CLI issue #1493,
"[Question]: Is using `agy acp` from a non-editor ACP client permitted under the Additional
Terms?" (<https://github.com/google-antigravity/antigravity-cli/issues/1493>). The issue was
opened 2026-11-10 and **closed as completed on 2026-11-17**. The assigned collaborator
`manirajc` answered on 2026-11-12:

> "`agy acp` is not restricted to a fixed list of code editors. Any interactive ACP v1 client, including editors like Zed, JetBrains IDEs, and Xcode as well as custom or non-editor interactive ACP UIs, may launch the unmodified `agy acp` binary when a human user is directly driving the session. What is not permitted under consumer sign-in (`oauth-personal`) is using `agy acp` as a backend worker inside a third-party coding agent, autonomous agent harness, or background orchestrator."

> "Yes, if authenticated with consumer Google Account OAuth (`oauth-personal`). Section 6 applies to using the Service in connection with third-party tools or harnesses regardless of whether the wrapper extracts the raw OAuth token or spawns `agy acp` / `agy -p` as a subprocess, and there is no carve-out for single-account or personal use."

> "Having another agent, autonomous loop, or background task queue generate prompts and drive `agy acp` or `agy -p` programmatically is not permitted on consumer OAuth, nor is overriding Antigravity's system identity instructions or automating account rotation."

> "`agy acp` and `agy -p` natively support API-key and Google Cloud pay-as-you-go authentication, which are governed by their respective API and Google Cloud terms rather than consumer subscription OAuth."

### The four questions

1. **Programmatic/automated use of the subscription through `agy acp` / `agy -p` — permitted, restricted or silent?**
   Restricted. The terms and FAQ prohibit third-party software/harnesses on consumer
   (`oauth-personal`) sign-in. The maintainer's answer permits only a human directly driving
   an interactive ACP session; an agent harness is expressly excluded.
2. **May a third-party product be the client that starts the session and reads output?**
   Only an interactive ACP client where the human writes and supervises each prompt. A
   product whose own agent generates system prompts, tool calls or turns is a "backend
   worker inside a third-party … agent harness" and is not permitted. The docs' "any editor"
   / "any ACP client" language describes technical compatibility, not the consumer-account
   permission; the maintainer's answer and section 6 control.
3. **Resale, redistribution, or serving other people's requests?**
   The broad section 6 language bars using the Service "in connection with products not
   provided by us," and the maintainer says there is "no carve-out for single-account or
   personal use." Account rotation and automated account switching are expressly prohibited;
   enforcement can include suspension or termination. No resale is conceivable on this path.
4. **The actual state of the tracker question.**
   Answered and closed. The answer is not "any ACP client is fine": it is "any **interactive**
   ACP client with a human directly driving is fine; a third-party agent harness is not."
   A follow-up about a framework injecting a system prompt automatically was posted but not
   answered before the issue closed; the earlier answer already covers an agent harness, so
   it does not create a permission for MyTutorOS.

### Product rule

Remove Antigravity consumer sign-in from the default-on set. MyTutorOS must not:

- spawn `agy acp` or `agy -p` from the tutor agent on `oauth-personal`;
- read, copy, log, store or proxy Antigravity OAuth credentials;
- automate account rotation or pool accounts.

If Antigravity remains in the product, it may appear only in **API-key / Google Cloud mode**
(`GEMINI_API_KEY` via `gemini-api-key`, or `agent-platform` / ADC with the user's project),
clearly labelled "Gemini API billing — not your Google AI plan," under the applicable API
and Google Cloud terms. The only consumer-OAuth carve-out is a pure interactive ACP UI where
the human directly drives each turn and no product agent generates or orchestrates prompts —
which is not MyTutorOS's tutor-agent architecture. Do not rely on the ACP docs' "any ACP
client" line.

---

## 4. opencode — ALLOWED WITH CONDITIONS

### What the current pages say

**OpenCode Terms of Use**, effective 2026-11-25
(<https://opencode.ai/legal/terms-of-service>):

> "These Terms cover the website, the inference product and the hosted software. Open source software you run yourself is governed by its own license."

> "You will only use the Services for your own internal use, and not on behalf of or for the benefit of any third party, and only in a manner that complies with all laws that apply to you."

The restrictions list includes:

> "14. resells, sublicenses, or otherwise makes the Services, or any account, API key, credentials, or Credits, available to any third party, except as expressly approved by OpenCode in writing."

**OpenCode licence:** MIT (<https://github.com/anomalyco/opencode/blob/dev/LICENSE>). The
Terms of Use summary says open-source software you run yourself is governed by its own
license, and the repository is MIT-licensed.

**OpenCode Go FAQ** (accessed 2026-11-30, <https://opencode.ai/console/go>):

> "Yes. Go works with OpenCode and other coding agents that send typical coding-agent traffic, identify themselves with their own user agent and send a session ID. Claude Code, Codex, Hermes and Pi have been validated. Apps that don't send a session ID can't use Go models. They can use pay-as-you-go models, paid from your balance."

**OpenCode Claude Agent** (accessed 2026-11-30, <https://opencode.ai/docs/claude-agent>):

> "Use your Claude plan or another Claude Code login. Claude Agent runs Claude Code on your machine, so install Claude Code 2.1.248 or later and sign in first."

> "Claude Code calls the model, and OpenCode does everything else."

> "Claude subscription | None, your plan covers it"

**OpenCode providers** (accessed 2026-11-30, <https://opencode.ai/docs/providers/>):

> "Use a ChatGPT Plus or Pro plan instead of an OpenAI API key. Connect **OpenAI**, then choose **Sign in with ChatGPT** or one of the legacy **Codex** sign-in methods. Usage counts against your plan, so these models show no cost."

### The four questions

1. **Programmatic/automated use of the consumer subscription through opencode — permitted, restricted or silent?**
   The software is MIT and may be run, modified and distributed; OpenCode Go expressly allows
   other coding agents. The upstream subscription path is not governed by OpenCode alone:
   the current OpenCode docs route Claude subscriptions through the Claude Agent provider
   that runs Claude Code, and ChatGPT through Sign in with ChatGPT. A direct Claude Pro/Max
   OAuth provider is not in the current docs and must not be reintroduced.
2. **May a third-party product be the client that starts opencode and reads output?**
   Yes — MIT permits it, and OpenCode Go's FAQ explicitly names other coding agents as
   clients. If MyTutorOS redistributes an opencode binary it must keep the MIT copyright and
   permission notice.
3. **Resale, redistribution, or serving other people's requests?**
   MIT permits redistribution of the software with the licence notice. OpenCode's hosted
   Services may not be resold, sublicensed, or made available to third parties, and accounts,
   API keys, credentials and Credits may not be shared. Each user must use their own OpenCode
   Go key / provider account; MyTutorOS must not bundle one key for all users or resell model
   access. Upstream providers add their own no-pooling/no-resale rules.
4. **Not applicable (Antigravity-specific).**

### Product rule

Ship the opencode backend only as a launcher for the user's **own installed opencode**,
using only the user's own provider connections:

- ChatGPT plan → the OpenAI Sign in with ChatGPT / Codex path, under the OpenAI conditions above;
- Claude plan → the **Claude Agent** provider that runs the user's Claude Code, under the
  Anthropic conditions above; never direct Claude Pro/Max OAuth;
- OpenCode Go → the user's own key, with MyTutorOS's own user agent and a per-session ID
  (OpenCode Go rejects clients that do not send a session ID); never a shared or bundled key;
- API keys → normal API billing.

Keep the MIT notice if a binary is redistributed. Do not pool, resell or share credentials,
and do not use one user's subscription for another user's requests. Disclose: "Runs OpenCode
on this computer with your own provider account; usage counts against your own plan or key."

Because the model picker can mix permitted and prohibited upstream paths, the backend needs
a per-provider guard: if the user's opencode is configured with a direct Claude Pro/Max OAuth
connection, do not offer those models; show the Claude Agent path instead. If the guard cannot
tell, default the opencode backend off.

---

## Cross-cutting product requirements

These apply to every backend that ships:

1. **Local only.** The vendor CLI/ACP process runs on the user's machine, under the user's
   OS account. Requests originate from that machine (or a runtime the user controls). No
   MyTutorOS server relays the user's subscription requests.
2. **User's own sign-in.** The user authenticates in the vendor's own flow. MyTutorOS never
   offers the vendor's login form, never asks for a password or one-time code, and never
   copies a credential out of the vendor's store. Where the vendor's documented flow requires
   a local token (OpenAI SIWC), it lives only in the OS credential store on the user's
   machine, under the user's control.
3. **No resale, pooling or intermediation.** One account per user; no shared keys, no account
   rotation, no using one user's plan for another user's request, no charging for plan usage.
4. **Disclosure in-product.** Each backend shows: runs on this computer; uses the user's own
   sign-in; usage counts against the user's own plan; MyTutorOS never sees or proxies the
   token; where to manage usage and revoke access (the vendor's own settings/CLI).
5. **Kill switch per backend.** Terms change; Google answered the ACP question only in
   November 2026. Each backend needs a remote flag and a clear "backend unavailable — use an
   API key" state, without breaking existing sessions.
6. **No credential telemetry.** Detection may ask the CLI for its own status/version/model
   list; it may not parse `auth.json`, keychains, token caches or session files. Logs and
   analytics must not contain prompts, outputs, tokens, account identifiers or learner PII.
7. **Legal/owner actions, not engineering guesses.**
   - Anthropic: the product entity must accept the Commercial Terms before the Claude backend
     ships. Owner/counsel.
   - OpenAI: obtain OpenAI's confirmation/approval for Sign in with ChatGPT plan usage before
     the Codex backend ships; the local CLI-reuse mode stays default-off until OpenAI confirms
     it for a third-party app. Owner.
   - Google: no consumer-OAuth path; any Antigravity API-key mode is a separate product
     decision and separate billing disclosure.
   - OpenCode: no account-level action; keep the MIT notice and the per-provider guard.

## Consequences for design doc 81 (not edited here)

- The "never store the subscription token" hard requirement needs the OpenAI SIWC exception
  described above; otherwise the Codex SIWC path cannot refresh tokens.
- The acceptance criterion "on a clean Windows install with `claude`, `codex` and `opencode`
  installed and signed in, the product offers all three" is still valid for Claude and
  opencode; Codex is conditional on SIWC onboarding, and Antigravity must be removed from
  that list.
- The auth hand-off section should say explicitly: "start the vendor's own login; never
  collect the credential; never parse the vendor's credential store."
- The settings page should show a per-backend badge: "Your own plan", "API billing", or
  "Not supported on this account", so the user can tell which terms apply.

## What remains unverified

- MyTutorOS's acceptance into OpenAI's Sign in with ChatGPT programme: not applied for and
  not verified. The Codex verdict is therefore "allowed with conditions", not "cleared to
  ship".
- Anthropic Commercial Terms acceptance by the product entity: not done here; owner/counsel.
- The exact Anthropic/Google/OpenCode in-product wording is a proposed rule, not vendor-
  prescribed copy (OpenAI's UI/UX guidelines are prescribed and quoted above).
- The Antigravity follow-up about framework-injected system prompts was not answered before
  issue #1493 closed; the main answer already excludes an agent harness, so this does not
  change the verdict.
- Terms can change without notice. Re-check these pages before each release; the dates above
  are the evidence date.

## Sources (all accessed 2026-11-30)

| # | Source | Used for |
| --- | --- | --- |
| 1 | <https://code.claude.com/docs/en/legal-and-compliance> | Claude Code in products; OAuth vs API key; no token collection; platform hosting exception |
| 2 | <https://www.anthropic.com/legal/consumer-terms> (effective 2025-10-08) | Consumer prohibition on automated access, competing products, resale |
| 3 | <https://www.anthropic.com/legal/commercial-terms> (effective 2025-06-17) | Commercial resale restriction; product-entity terms |
| 4 | <https://opencode.ai/docs/claude-agent> | Corroboration: Claude Code calls the model, OpenCode runs the rest |
| 5 | <https://openai.com/policies/terms-of-use/> (effective 2026-01-01) | General OpenAI prohibitions |
| 6 | <https://developers.openai.com/siwc/token-sharing-open-source> | ChatGPT plan usage for open-source apps; paid/remote interest form |
| 7 | <https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server> | Third-party app drives Codex app-server with the user's OAuth token |
| 8 | <https://openai.com/policies/sign-in-with-chatgpt-terms/> (effective 2026-11-04) | Local token storage; no pooling/resale; user control; no charge |
| 9 | <https://developers.openai.com/siwc/ui-ux-guidelines> | Required in-product disclosure |
| 10 | <https://developers.openai.com/siwc/request-client-id> | Select-group/waitlist condition |
| 11 | <https://developers.openai.com/codex/auth> | Sign in with ChatGPT vs API key; local credential cache warning |
| 12 | <https://developers.openai.com/codex/open-source> and <https://github.com/openai/codex/blob/main/LICENSE> | Codex CLI/app-server open source; Apache-2.0 |
| 13 | <https://antigravity.google/terms> | Additional Terms §6: third-party software is a breach |
| 14 | <https://antigravity.google/docs/faq> | Third-party access violation; `agy -p` wrapping not supported |
| 15 | <https://antigravity.google/docs/ide/extensions/acp> | "any editor"/"any ACP client" technical compatibility |
| 16 | <https://github.com/google-antigravity/antigravity-cli/issues/1493> (closed 2026-11-17; answer 2026-11-12) | Actual state: interactive human-driven ACP only; agent harness prohibited |
| 17 | <https://opencode.ai/legal/terms-of-service> (effective 2026-11-25) | OSS governed by its own licence; no resale/sharing of hosted services |
| 18 | <https://github.com/anomalyco/opencode/blob/dev/LICENSE> | MIT licence |
| 19 | <https://opencode.ai/console/go> | Go works with other coding agents; user agent + session ID |
| 20 | <https://opencode.ai/docs/providers/> | ChatGPT plan sign-in; Go as provider |
