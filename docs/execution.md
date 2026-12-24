# Managed execution pilot

Run `npm run demo:execution` from the checkout or `smr demo execution` after installation. The demo starts a temporary HTTPS service and sorts a warehouse shipment list. It tries to confirm twice, requests a press announcement that requires review and revokes an employee's access between preview and confirmation. Only the first task runs. The worker sorts numbers locally and the model catalog is simulated. The demo uses no subscription quota.

## What changes for a team

The [managed policy picker](managed.md) keeps the task on the employee's device until they send it through their own client. **The execution pilot sends the full task to a separate service at preview time.** Only use it for non-sensitive text. The service gets the employee's team from their certificate and asks the organization's adapter which subscription models are available. Employees cannot supply a model catalog, grant, tool settings or risk score.

This path is optional. The existing pickers and `smr policy-serve` do not send prompts to an execution service. Clients that can access a provider independently can still bypass this path.

## Run the service with a trusted adapter

1. Use the [server and client certificate setup](managed.md#configure-a-service) with a separate endpoint and port for execution. Keep the service, membership file, policy file or store, and credentials under administrator control. Use one organization per instance.
2. Add `executionProjects` to each pilot member in the server's membership file. A project must appear in both `projects` and `executionProjects` and be granted by policy. Omission disables execution. Members marked sensitive cannot execute. For example, keep the existing certificate fingerprint and set the member's remaining fields as follows.

```json
{
  "team": "marketing",
  "projects": ["launch", "press"],
  "executionProjects": ["launch"]
}
```

3. For a built-in worker, follow the [Claude Code setup](provider.md), [Codex setup and compatibility warning](codex-provider.md) or [Pi setup](pi-provider.md). For a custom adapter, import the service in the trusted process that owns the provider connection. Supply an implementation of `ExecutionHost`. The following example assumes your application already provides a `sessions` object.

```js
import { createExecutionService } from "@rajveerx11/smart-model-router/execution";

export function start(path, sessions) {
  const service = createExecutionService(path, {
    async inspect(principal, signal) {
      const account = await sessions.forEmployee(principal, signal);
      return {
        harness: account.harness,
        session: account.generation,
        allowedProviders: account.providers,
        models: account.models
      };
    },
    async execute({ principal, session, model, text, signal }) {
      return sessions.submitTextOnce({ principal, session, model, text, signal });
    }
  });
  service.server.listen(service.port, service.host);
  return service;
}
```

The principal includes the certificate fingerprint, organization, team and project. Bind it to the correct employee account. Refresh the catalog on each inspection, use a stable nonempty session identifier that changes when the account or its grants change, and return [v1 model profiles](../examples/gpt.json) with confirmed access and billing. Never share a personal login across employees.

The adapter must check that binding at dispatch and run a fresh **text-only** request on the selected model. Disable all tools, file access, images, fallback models and automatic retries. Honor the abort signal. Return `{model, output}` with the actual model key and final text. The router excludes tasks requiring tools or images and withholds mismatched responses. It cannot enforce the internals of a provider adapter. See the [working local adapter](../benchmark/execution.mjs) for a complete offline example.

## Connect a client

Use a separate [client configuration](managed.md#connect-a-picker) pointing at the execution endpoint. Keep it fixed through confirmation. The host must show the task destination before preview, then present the suggested model and eligible alternatives and wait for the user's choice.

```js
import { executeManaged } from "@rajveerx11/smart-model-router/execution";

export async function chooseAndRun(clientPath, text, pick) {
  const offer = await executeManaged(clientPath, { action: "preview", text });
  if (offer.status !== "preview" || !offer.ticket) return offer;
  const { ticket, result } = offer;
  const model = await pick(result);
  return executeManaged(clientPath, model
    ? { action: "confirm", ticket, model }
    : { action: "cancel", ticket });
}
```

For other languages, call `smr execution /path/to/execution-client.json` once per action with one JSON object on stdin, or POST JSON to `/v1/execution/{organization}/{project}` over mutually authenticated HTTPS. Keep tickets and prompts out of command arguments and logs.

| Action | Request | Result |
| --- | --- | --- |
| Preview | `{"action":"preview","text":"Draft a supplier email."}` | `preview` includes the routing result and a one-use ticket. A null ticket means stop. |
| Confirm | `{"action":"confirm","ticket":"<ticket>","model":"<offered model key>"}` | `completed` includes the model and output. Completion does not establish answer quality. |
| Cancel | `{"action":"cancel","ticket":"<ticket>"}` | `cancelled` consumes the ticket without calling the worker. |

A confirmation consumes the matching ticket before the server refreshes the grant, policy and model session. The original task stays fixed. A changed policy, revoked grant, changed account, expired ticket or disallowed selection stops execution. If the result is `unconfirmed`, the connection fails or the request times out, the task may already have run. Check the host before starting again. Codex may report `MODEL_ATTRIBUTION_UNAVAILABLE` for insufficient model evidence or `THREAD_USAGE_UNAVAILABLE` when the model is identifiable but the required usage group is missing. Both [attribution checks](codex-provider.md#model-attribution) keep the answer withheld. The CLI exits nonzero on denial, busy, unconfirmed or transport errors.

## Operations and limits

- Remove a project from `executionProjects` to pause access for that employee. Changes take effect on the next check. To change policy one team at a time, use a [policy store](managed.md#stage-and-roll-back-a-policy). A submitted job cannot be recalled. The pilot cannot prove that a person clicked a confirmation button in a custom client.
- A ticket expires after two minutes. Task text lives in process memory while pending and during execution. Expired tickets are swept every ten seconds and before processing actions. Limits are eight pending tickets per employee and project, 256 total, 32 active requests and 1 MiB per message. Execution uses a two-minute request deadline.
- By default, `service.audit()` returns a copy of the latest 1,000 decision events within 24 hours. Events contain a server-generated request ID, time, scope, policy revision, status and optional model. They exclude prompts, answers, certificate fingerprints, session IDs and tickets. Unrecognized requests without a valid grant or ticket have no decision trace.
- Restarting clears pending choices. Custom adapters default to in-memory audit history. The built-in workers persist decision events in SQLite for the configured retention period and support administrator-managed credential rotation. Use a single instance for testing. The personal learning store stays separate.
