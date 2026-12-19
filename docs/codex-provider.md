# Managed Codex execution pilot

**Compatibility warning.** A live Codex CLI 0.177.4 pilot completed two approved turns but returned no per-thread model attribution. The worker withheld both answers. **A confirmed task can consume quota even when the client sees `unconfirmed`.** Use preview and cancellation until you have verified attribution in a controlled pilot for your version and account.

## Set up a worker

1. Configure [mutual TLS, membership and policy](managed.md#configure-a-service). Give the worker its own endpoint, [project execution grants](execution.md#run-the-service-with-a-trusted-adapter) and private SQLite file. Use one organization per service. Put configuration outside the checkout in an administrator-owned directory with mode `0700`.
2. Use a trusted absolute Codex executable on Linux. Give each employee a separate, administrator-controlled home with a first-party ChatGPT login in `.codex`. Sign in through the official client. Never copy tokens, share accounts or point the worker at a development home. Require private file credentials, canonical directories, and no user config, custom skills, instructions or hooks. Codex's own `skills/.system` directory is allowed. Check that the organization permits this deployment.
3. From the worker OS account, run the following enrollment command. In a source checkout, build with `npm run build` and use `node dist/cli.js` in place of `smr`.

```sh
smr codex-identity /usr/bin/codex /srv/smr/homes/alex
```

Enrollment checks the active subscription, effective configuration, usage eligibility and model catalog. It prints only `identity` (a SHA-256 digest of the ChatGPT user ID and usage account ID) and `subscriptionType`. Keep both private. Enrollment and preview can contact OpenAI to read account information. Neither starts a model turn.

4. Create `accounts.json` using those two values and the matching member certificate fingerprint. Each fingerprint, home and identity must be unique. List only exact, profiled IDs independently verified as included for this employee. The examples below are illustrative. Visibility in the model catalog does not establish per-model billing.

```json
{
  "organization": "northwind",
  "accounts": [{
    "fingerprint256": "<employee certificate SHA-256 fingerprint>",
    "home": "/srv/smr/homes/alex",
    "identity": "<64 lowercase hex digits from enrollment>",
    "subscriptionType": "team",
    "generation": 1,
    "includedModels": ["gpt-6-luna", "gpt-6.1-sol"]
  }]
}
```

5. Save `worker.json` next to the server configuration. The CLI selects this adapter by `codexPath`. A worker cannot specify both Codex and Claude paths.

```json
{
  "serverFile": "server.json",
  "accountsFile": "accounts.json",
  "codexPath": "/usr/bin/codex",
  "auditFile": "audit.sqlite",
  "retentionDays": 7
}
```

6. Start the service with `smr execution-serve /srv/smr/worker.json`. From a [configured client](execution.md#connect-a-client), preview a non-sensitive task. The **full task goes to the worker** at preview time.

```sh
printf '%s\n' '{"action":"preview","text":"Draft a supplier email about a delayed shipment."}' \
  | smr execution /path/to/client.json
```

Cancel the first offer. For an authorized test, get a fresh preview and explicitly confirm one offered key such as `openai-codex/gpt-6-luna`. Use the [client action formats](execution.md#connect-a-client). Keep tickets out of logs and shell history. A confirmation consumes its ticket even if a later check fails.

## What the worker checks

- **Before sending.** The [Codex app server](https://developers.openai.com/codex/app-server/) must report the expected home, ChatGPT account, plan, OpenAI provider, standard tier, ordinary usage allowed and no spend or rate-limit block. Only visible text models intersecting the administrator list and team policy can be offered. The worker rechecks the login, catalog, employee binding and project grant before passing text to `turn/start`.
- **Isolation.** A fresh stdio process receives only the employee home, Codex home and fixed PATH. It starts in an empty temporary directory. The worker requests an ephemeral read-only thread with no sandbox network, environments, dynamic tools or provider fallback. It disables shell execution, web search, apps, plugins, hooks, subagents, image tools, memory and history through [Codex configuration](https://developers.openai.com/codex/config-reference/). It rejects MCP servers, server requests, tool items and reroutes. It never grants permissions. Run native clients inside OS isolation for stronger boundaries. The service itself does not create a container. Native provider processes can have their own logs, retries and network access.
- **Before returning text.** The thread, turn and final message must match. The worker requests `account/usage/read` with the ephemeral thread ID and requires exactly one usage group with positive output and total token counts for the selected model. Only a null report triggers up to four extra read-only checks after waits of 1, 3, 6 and 10 seconds. No model request is repeated. The worker rechecks the binding and policy before returning a verified result. These checks cannot establish the final charge.
- **Audit and revocation.** The [shared audit and retention rules](provider.md#audit-and-limits) apply. SQLite stores the decision and model key, never the text, answer, ticket, login or fingerprint. The service records submission before handing off to the adapter, so a failure during thread setup can also be `unconfirmed`. Do not automatically retry. To revoke access, atomically remove the account entry. For rotation, let submitted work settle, sign in again, re-enroll and increase `generation` before restoring the entry. Update membership too when rotating certificates.

## Verification

Run `npm run build && node --test test/managed-codex.test.js` for [offline integration tests](../test/managed-codex.test.js) with real child processes, mutual TLS and SQLite. The simulated server supplies both matching and conflicting model reports. A library host can import `createCodexService` and `codexIdentity` from `smart-model-router/managed-codex`.

On 2026-12-19, a Linux Bubblewrap sandbox mounted the existing login read-only for two separate, explicitly approved GPT-6 Luna tasks. The native client reported ordinary usage available, accepted the exact thread model, and completed one turn per task. The first usage lookup returned no model evidence. On the second task all five lookups returned `threadUsage: null`. Both private audit files showed `offered`, `submitted`, `unconfirmed` after reopening. Neither answer was released or scored. The temporary credentials for mutual TLS and the audit files were removed. The successful answer-release path has only been verified with simulated usage reports.
