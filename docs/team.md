# Team policy pilot

Use the simulator offline or opt into team mode in a connected picker. Both use the same policy and exclude personal ratings. Team mode is a local pilot. Anyone who controls the launch environment can change or disable it.

For centrally assigned membership, see the [managed policy pilot](managed.md). The local setup below takes its team from a config file.

## Connected pickers

Set `SMR_TEAM_CONFIG` to the path of a [configuration file](../examples/team-marketing.json) when starting a picker. The following commands use a sample organization and the connected account.

```sh
SMR_TEAM_CONFIG=examples/team-marketing.json npm run codex
SMR_TEAM_CONFIG=examples/team-marketing.json npm run claude
SMR_TEAM_CONFIG=examples/team-marketing.json npm run pi
```

The banner identifies the organization, team, project and policy revision. In Pi, type `/smart` to open the picker. Only confirm models known to be included in your subscription. Try “Draft a thank you email to our supplier” and cancel at the model list. Change the project to `press` in a copy of the sample config to see the review stop.

| Host | What happens after a choice |
| --- | --- |
| Codex | Type `send` to confirm one new turn. The router refreshes the catalog, account and policy before submission. |
| Pi | Select only or switch and send once. The router checks policy before switching and again after the switch. A late change can leave the model selected without sending the prompt. |
| Claude Code | After a second sign-in check, the advisor prints permitted `/model` commands. It cannot apply a selection or monitor a native session. |

The config contains `organization`, `team`, `project` and `policyFile`. Relative policy paths resolve from the config directory. Use an absolute config path when launching from different directories. Each file must be valid JSON up to 1 MiB. Missing files, invalid scope and policy changes during selection stop the picker. Omit the environment variable for personal mode. Combining team mode with `--feedback` is rejected.

Model lists are filtered before you confirm plan access. Requests requiring a denied capability are blocked. If any capability is denied, other recommendations stay in preview because the adapters cannot enforce runtime restrictions. Review-required requests stop without submission or a Claude command. The optional config field `sensitive: true` marks every task sensitive. These adapters lack a trusted sensitive-provider list, so they withhold such requests. They do not automatically identify confidential text.

These checks cover only the router's connected pickers. A production deployment needs authenticated membership, centrally managed policy and enforcement in the execution service. The standalone simulator and personal routing API keep their explicit inputs.

## Try the example

```sh
npm run demo:team
npm run --silent policy -- examples/team-policy.json northwind marketing press < examples/gpt.json
```

The second command accepts a policy file, organization, team and project in that order. It reads a [v1 routing request](../examples/gpt.json) from stdin. Change `press` to `launch` to see the same marketing email without a mandatory project review. Select `internal` as marketing to test a membership rejection.

To compare a new policy before releasing it, run the same request against both files. `result.reviewRequired`, `result.model` and `audit.blocked` show what would change. In managed mode you can then [stage the new policy](managed.md#stage-and-roll-back-a-policy) for selected teams.

The [sample policy](../examples/team-policy.json) uses invented teams. The catalog describes the models a host has discovered. A policy can only narrow this set.

| Field | Behavior |
| --- | --- |
| `version` and `revision` | Version 1 defines the file format. Increment the positive revision for each published change. A [policy store](managed.md#stage-and-roll-back-a-policy) enforces this. |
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
import { prepareTeamSelection, type TeamSnapshot } from "@rajveerx11/smart-model-router/team";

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
