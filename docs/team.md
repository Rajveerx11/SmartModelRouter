# Team policy pilot

Use the simulator to check what different teams could select before connecting a host. It runs locally, sends no prompts and never reads personal ratings. The personal Codex, Claude Code and Pi commands still operate independently.

## Try the example

```sh
npm run demo:team
npm run --silent policy -- examples/team-policy.json northwind marketing press < examples/gpt.json
```

The second command accepts a policy file, organization, team and project in that order. It reads a [v1 routing request](../examples/gpt.json) from stdin. Change `press` to `launch` to see the same marketing email without a mandatory project review. Select `internal` as marketing to test a membership rejection.

The [sample policy](../examples/team-policy.json) uses invented teams. The catalog describes the models a host has discovered. A policy can only narrow this set.

| Field | Behavior |
| --- | --- |
| `version` and `revision` | Version 1 defines the file format. Increment the positive revision for each published change. |
| `organization`, `teams`, `projects` | Exact IDs. Each project lists its permitted teams. Unknown scopes, duplicate definitions and unrecognized fields fail validation. |
| `allowedModels` | Required organization list of exact provider/model IDs. Team and project lists intersect it. An empty list removes all options. |
| `denyCapabilities` | Any layer can block tasks requiring `webSearch`, `fileWrite`, `image` or `tools`. Inferred and inherited requirements count. |
| `allowSensitive` | Sensitive requests require an explicit organization opt-in and host-approved sensitive provider. A team or project can still decline. |
| `requireReview` | Any layer can require review. A lower layer cannot remove an existing requirement. |

## Read a decision

A successful evaluation returns `result` and `audit`. Check `result.decision` before showing a chooser. A valid policy can produce `abstain` with `POLICY_BLOCKED`, or a recommendation that requires review. The CLI exits successfully for both because it completed the simulation. Input, membership and policy errors return a nonzero exit code. Never retry through the personal picker when the team route is unavailable.

The audit object reports scope, revision, routing version, decision code, review status and applied or blocking rules. It includes the suggested model when one is available. The simulator does not persist an audit log. Treat team names and model IDs as internal metadata.

## Host integration

A trusted host can import `evaluateTeam(request, policy, scope)` for previews, or use the one-time confirmation helper. The host supplies the same pending request ID and a fresh snapshot on each read. The snapshot includes `request`, `policy`, `scope` and a nonempty session identifier.

```ts
import { prepareTeamSelection, type TeamSnapshot } from "smart-model-router/team";

export function offer(readCurrent: () => TeamSnapshot) {
  const choice = prepareTeamSelection(readCurrent);
  if (choice.result.decision !== "recommend" || choice.result.reviewRequired) {
    return { result: choice.result, audit: choice.audit };
  }
  return { result: choice.result, audit: choice.audit, confirm: choice.confirm };
}
```

Call `confirm(selectedModelKey)` immediately before submission and only after an explicit user choice. It reads the current snapshot again, checks the original task, scope, session, policy and catalog, and returns the chosen model and audit details. Any mismatch, excluded choice, required review or second confirmation stops the selection. Discard the selection on cancellation. Keep the object in memory only while the chooser is active.

The helper never submits a model request. The host must authenticate identity, load authoritative policy, enforce runtime tool permissions, handle approvals and prevent replay at execution time. The simulator accepts user-supplied scope for testing. It cannot enforce organization-wide access, control a separate CLI, or prevent use of a tool that was never inferred from the prompt.

See the [team tests](../test/team.test.js) for simulated permissions, stale choices and override behavior.
