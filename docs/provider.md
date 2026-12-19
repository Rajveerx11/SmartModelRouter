# Managed Claude Code pilot

The worker uses the employee's existing Claude Code login for a confirmed, low-risk text task. **Preview sends the full task to the worker.** The worker checks the login locally. It passes the task to Claude Code only after confirmation. Use non-sensitive sample text and a dedicated test environment.

## Set up one organization

1. Configure [mutual TLS, membership and policy](managed.md#configure-a-service). Give the worker its own port and add [explicit execution grants](execution.md#run-the-service-with-a-trusted-adapter). Keep all files outside the checkout in an administrator-controlled directory with mode `0700`.
2. Use a trusted absolute Claude Code executable on Linux. Give each employee a dedicated, administrator-controlled home with its own native first-party sign-in. Verify that your organization permits this use. Do not copy tokens or share accounts. Home and `.claude` paths must be canonical directories.
3. Run the following as the worker OS user to check enrollment.

```sh
smr claude-identity /usr/bin/claude /srv/smr/homes/alex
```

The command returns `identity` (a SHA-256 hash of normalized email and provider organization ID) and `subscriptionType`. Treat both as private. The CLI must report a stored login, matching organization and the expected configuration directory. Missing metadata blocks execution.

4. Set up `accounts.json` with the employee certificate fingerprint and both values from enrollment. The organization must match the policy. Homes, identities and fingerprints must each be unique. This example uses illustrative model IDs. **Only list models you verified are included for this employee.** The router cannot verify quota, extra usage charges or current entitlements. Disable additional spending at the provider if required.

```json
{
  "organization": "northwind",
  "accounts": [{
    "fingerprint256": "<employee certificate SHA-256 fingerprint>",
    "home": "/srv/smr/homes/alex",
    "identity": "<64 lowercase hex digits from enrollment>",
    "subscriptionType": "team",
    "generation": 1,
    "includedModels": [
      { "alias": "haiku", "id": "claude-haiku-4-5-20251001" },
      { "alias": "sonnet", "id": "claude-sonnet-4-6" }
    ]
  }]
}
```

5. Save `worker.json` next to `server.json`. File references resolve from the worker file. Use a separate, private SQLite file per organization.

```json
{
  "serverFile": "server.json",
  "accountsFile": "accounts.json",
  "claudePath": "/usr/bin/claude",
  "auditFile": "audit.sqlite",
  "retentionDays": 7
}
```

6. Start the worker with `smr execution-serve /srv/smr/worker.json`. From a [configured client](execution.md#connect-a-client), try a preview and cancel it before testing paid or quota-consuming execution.

```sh
printf '%s\n' '{"action":"preview","text":"Draft a supplier email about a delayed shipment."}' \
  | smr execution /path/to/client.json
```

Send a cancellation or confirmation on stdin using the [action formats](execution.md#connect-a-client). Avoid saving tickets in shell history. Clients see policy aliases such as `anthropic/sonnet`. The worker requests the matching full ID. A response needs one successful turn ending in `end_turn` and exactly that ID in `modelUsage`. The model entry must have a nonnegative input count and a positive output count equal to `usage.output_tokens`. An unexpected ID, extra model or changed login withholds the answer. Never automatically retry an uncertain result.

## Live pilot

On 2026-12-19, a local mutual TLS client previewed and cancelled a low-risk drafting task. A fresh preview and explicit confirmation then ran once through Claude Code 2.1.346 on Linux. The test used a temporary account mapping, an empty working directory and a Bubblewrap sandbox with read-only access to the existing login files. The sandbox was part of the test setup. The worker does not create it automatically.

- **Eligibility.** The native CLI reported a first-party Pro login. Before confirmation, `/model` listed Haiku 5.5 and `/usage` showed remaining session and weekly capacity with usage credits off. [Anthropic documents how signed-in print mode uses subscription limits](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan). The result did not include a per-request billing receipt.
- **Execution.** Claude reported one turn, `end_turn` and only `claude-haiku-5-5` in `modelUsage`. The router did not retry. The draft contained 17 whitespace-separated words against a target of fewer than 15. Count this as a missed instruction even though execution completed.
- **Audit.** Reopening the private SQLite file after shutdown showed `offered`, `submitted` and `completed` for one request ID and the alias `anthropic/haiku`. The file excluded the task, answer, ticket, account hash and certificate fingerprint. The temporary test database and certificates were removed.

A separate sandboxed sorting test on the same CLI returned the expected order. Only `claude-haiku-5-5` appeared in the model breakdown. The model and overall usage each reported 12 output tokens. The private database recorded one offer, submission and completion.

To repeat the check, verify the current login, model and usage settings, then use the preview, cancellation and fresh confirmation steps above with a non-sensitive task. Each live run needs its own approval. The offline suite never submits this request.

## Rotate or revoke access

Remove the employee's entry atomically to pause new submissions. Let any submitted jobs finish. Rotate the login through Claude Code, run enrollment again and publish a replacement entry with an increased `generation`, even for the same login. Update both membership and account files when replacing a certificate. The worker reloads account mappings, so old offers fail after a generation change. Restart to reload TLS or worker settings. Native token refresh and revocation remain with the provider.

## Audit and limits

- The worker logs time, request ID, team, project, policy revision, status and optional model alias in SQLite. The database stores the organization once. It excludes prompts, answers, account hashes, credentials, certificates and tickets. The service refuses to dispatch if it cannot record submission. A missing completion after submission means the outcome is uncertain.
- Retention is 1–365 days. Expired rows are removed at startup, during requests and on a ten-second timer. Apply a separate retention policy to any backups. A restart clears all pending tickets. To inspect recent decisions locally, run `sqlite3 -readonly /srv/smr/audit.sqlite 'SELECT * FROM events ORDER BY rowid DESC LIMIT 20'` or use `service.audit()` on a service created with `createClaudeService` from `smart-model-router/managed-claude`.
- Each invocation runs in an empty temporary directory with only HOME and a fixed PATH supplied by the worker. The [Claude Code flags](https://code.claude.com/docs/en/cli-reference) request safe mode, no tools, no commands, no MCP configuration and no persisted session. The provider can still have its own policies, logs and retries. All native processes share the worker OS permissions. Use OS isolation for stronger boundaries. Keep sign-ins fixed during execution because status checks and submission are separate processes.
- Run `npm run build && node --test test/managed-claude.test.js` for the [offline integration suite](../test/managed-claude.test.js). It uses real mutual TLS, SQLite and child processes with a simulated Claude executable. It verifies routing and access controls without spending model quota.
