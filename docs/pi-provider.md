# Managed Pi execution pilot

The worker uses Pi's built-in `openai-codex` subscription provider. Each employee has a dedicated Pi home and certificate. A fresh Pi process runs the [managed extension](../src/pi-bridge.ts) without a conversation or agent loop. The interactive `/smart` picker is separate.

**Pilot status.** Pi 1.10.0 on Linux completed a [live check](#live-pilot) with GPT-6 Luna on one ChatGPT subscription. Other models, plans and per-request billing remain unverified. Limit deployment to controlled pilots. A confirmed turn may use quota even when the worker withholds its answer.

## Enroll an employee

1. Configure [mutual TLS and membership](managed.md#configure-a-service) and [project execution grants](execution.md#run-the-service-with-a-trusted-adapter). Give the worker its own endpoint and SQLite audit file. Use a trusted Pi executable and administrator-controlled directories outside the checkout, with directory permissions `0700`. Confirm the organization and subscription allow this use.
2. Sign in to `openai-codex` using [Pi's ChatGPT subscription flow](https://docs.pi.dev/latest/subscriptions) as the worker OS account in a dedicated home. Use a separate home per employee. The only entry in `.pi/agent/auth.json` must be that stored OAuth login. Use a regular file with permissions `0600`, no hard links and no symlinked paths. Keep this account out of interactive use. Never copy a developer's credential file into the project.
3. Build with `npm run build`. Run the following command using the same executable and home the service will use.

```sh
node dist/cli.js pi-identity /usr/bin/pi /srv/smr/homes/alex
```

Enrollment prints only the account identity digest and plan. Keep both private. The worker checks the credential file format before launching Pi. Pi can refresh its login. Enrollment, preview and confirmation read the current usage limits from the first-party service. Enrollment and preview never request generation.

4. Create `accounts.json` with the two enrollment values and the employee's certificate fingerprint. Verify the exact IDs against the employee's plan independently. Pi's built-in catalog cannot establish per-model pricing or entitlement. Include only models available without extra charges.

```json
{
  "organization": "northwind",
  "accounts": [{
    "fingerprint256": "<employee certificate SHA-256 fingerprint>",
    "home": "/srv/smr/homes/alex",
    "identity": "<64 lowercase hex digits from enrollment>",
    "subscriptionType": "plus",
    "generation": 1,
    "includedModels": ["gpt-6-luna", "gpt-6.1-sol"]
  }]
}
```

5. Save `worker.json` next to the server configuration. Only one provider executable is allowed.

```json
{
  "serverFile": "server.json",
  "accountsFile": "accounts.json",
  "piPath": "/usr/bin/pi",
  "auditFile": "audit.sqlite",
  "retentionDays": 7
}
```

6. Run `node dist/cli.js execution-serve /srv/smr/worker.json`. Use a [configured client](execution.md#connect-a-client) to preview a non-sensitive task. The service receives the entire text during preview.

```sh
printf '%s\n' '{"action":"preview","text":"Draft a supplier email about a delayed shipment."}' \
  | node dist/cli.js execution /srv/smr/client.json
```

Cancel the first offer. Each real submission needs a fresh ticket and explicit confirmation of one offered model key. Send the ticket over stdin. Keep it out of shell history. A library host can import `piIdentity` and `createPiService` from `smart-model-router/managed-pi`.

## What the worker checks

- **Subscription and binding.** Pi must report a stored subscription login, OAuth, the built-in Codex API and the first-party ChatGPT base URL. The extension derives the identity from the user and account IDs. It checks the plan, ordinary usage and spend controls with the same credential used for generation. The [usage endpoint](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/backend-client/src/client/rate_limit_resets.rs#L34-L45) and [Pi extension API](https://docs.pi.dev/latest/extensions) are version-sensitive. Changes or missing evidence can prevent execution.
- **Isolation.** The disposable home contains a link to the private login. Pi receives no inherited API keys, user settings, project context, tools, MCP servers or discovered extensions. Only the worker extension is loaded. It calls Pi's model registry directly with one text message. User text cannot become a Pi command. The worker itself does not create an OS sandbox. Restrict filesystem and network access separately and trust the installed Pi binary and extension.
- **One request.** The worker requests standard service, disables retries and streaming transport fallback, and permits one generation POST to the fixed provider URL without redirects. It checks the current grant and catalog immediately before handing the task to Pi. After completion it rechecks the employee binding, usage eligibility, catalog and grant.
- **Answer release.** The raw provider completion must identify the exact model and response. Its status, token totals and final text must agree with Pi. The provider can report the service tier as `auto` while a response is in progress. The final receipt must name a standard tier. Tool calls, mismatches, missing receipts or failed checks withhold the result. This evidence does not establish the final charge. Treat `unconfirmed`, disconnects and timeouts as potentially submitted. Never retry automatically.
- **Revocation and audit.** Remove the binding to revoke access. For credential rotation, let pending work settle, sign in again through Pi, enroll again and increment `generation`. Update membership for certificate changes. The [shared retention rules](provider.md#audit-and-limits) apply. SQLite records decisions and selected model keys. Keep prompts, answers, credentials, tickets and provider events out of logs.

## Offline verification

Run `npm run build && node --test test/managed-pi.test.js`. The [integration tests](../test/managed-pi.test.js) run the compiled extension against a simulated registry in child processes with real mutual TLS and SQLite. They need no Pi installation or real account.

On 20 December 2026, a separate test ran the installed Pi 1.10.0 CLI inside a Linux network namespace with external networking disabled. A test extension supplied synthetic usage and streaming responses. Enrollment, preview, cancellation, one confirmed response, replay rejection and private audit checks passed. The test reopened SQLite after shutdown. No live model request was made.

## Live pilot

On 24 December 2026, the worker ran two separately approved GPT-6 Luna tasks with Pi 1.10.0 and a dedicated ChatGPT sign-in. Each run first cancelled a preview, which sent no generation request.

| Task | Provider result | Worker result |
| --- | --- | --- |
| Sort four numbers, ascending | Completed, 47 tokens | `unconfirmed`. The answer was withheld. |
| Sort four different numbers, descending | Completed, 47 tokens | `completed` with the correct answer |

The first run exposed a bug. The provider reported the service tier as `auto` in its progress events and `default` in the final receipt. The worker rejected the first event. It now accepts `auto` only before completion and requires an explicit standard tier in the final receipt. The first task was not sent again. The second run used the fixed worker.

Each confirmation sent one generation request, and a repeated confirmation was denied. The SQLite audit contained only the expected decisions, with no prompt, answer, credential, account identity or ticket. A local observer recorded event types, model names and token counts during the test. It is not part of the worker. Two short tasks cannot establish reliability or answer quality.
