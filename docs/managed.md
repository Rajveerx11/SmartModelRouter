# Managed policy pilot

An administrator assigns one team and a list of projects to each employee certificate. Codex, Pi and Claude Code ask the service for that assignment. The router still analyzes tasks and ranks models locally. The policy service never needs a provider login.

## Try it locally

With Node.js 22.13+ and the OpenSSL 3+ command line available, run `npm ci` and `npm run demo:managed`. The demo starts an HTTPS service on a temporary loopback port, generates short-lived test certificates and uses simulated GPT and Claude catalogs. It removes its directory and closes the listener on exit.

| Scenario | Expected outcome |
| --- | --- |
| Marketing drafts a supplier email | Luna or Haiku |
| Marketing drafts a press announcement | Review required |
| Marketing investigates a deadlock | No permitted model meets the requirements |
| Engineering investigates the same deadlock | Astra or Opus |
| Admin stages a stricter policy for marketing | Marketing needs review. Engineering is unchanged. |
| Admin rolls that policy back | Both teams use the original policy |
| Admin removes access while the picker is open | Confirmation fails |

## Configure a service

Use one service per organization. Provision a server certificate for the endpoint hostname, a trusted client CA bundle and a separate client certificate per employee. Use PEM files and keep private keys outside the repository and the model's accessible workspace. The pilot reads unencrypted key files. Restrict access to the process that needs each key. Demo keys are disposable.

Save this server configuration as `server.json` in an administrator-controlled directory. All relative paths resolve from the file containing them. The default bind address is loopback. For a shared test deployment choose an appropriate internal interface and use its certificate hostname in the client endpoint.

```json
{
  "host": "127.0.0.1",
  "port": 8443,
  "caFile": "employee-ca.pem",
  "certFile": "server.pem",
  "keyFile": "server.key",
  "policyFile": "team-policy.json",
  "membersFile": "members.json"
}
```

Start with the [sample organization policy](../examples/team-policy.json). Obtain the fingerprint from the issued employee certificate with `openssl x509 -in employee.pem -noout -fingerprint -sha256`. In the following example replace the placeholder with the uppercase colon-separated value after the equals sign.

```json
{
  "organization": "northwind",
  "members": [
    {
      "fingerprint256": "<employee certificate SHA-256 fingerprint>",
      "team": "marketing",
      "projects": ["launch", "press"]
    }
  ]
}
```

The directory rejects duplicate fingerprints. A grant must match both the requested project and the policy's team membership. A member with `"sensitive": true` has every task marked sensitive. The connected pickers currently have no approved sensitive providers, so they withhold those tasks.

Run `npm run policy:serve -- /path/to/server.json` from the router root. The service reads the directory and policy for every request. Replace each file atomically and increment the policy revision on publication, or use a [policy store](#stage-and-roll-back-a-policy) to release changes by team. Remove a member to revoke future checks. Restart the service to reload its TLS configuration. Each input file and policy response is limited to 1 MiB.

## Stage and roll back a policy

A policy file changes for everyone at once. To try a revision with a few teams first, keep releases in a policy store. In `server.json`, replace `policyFile` with `"policyStore": "policy.sqlite"` and restart the service. The service accepts one of the two settings, never both. The execution service and built-in workers read the same server file, so they can share one store.

Build the router, then run these commands from its root. Use the path your server configuration points to.

```sh
npm run --silent rollout -- init policy.sqlite policy-1.json
npm run --silent rollout -- stage policy.sqlite policy-2.json marketing
npm run --silent rollout -- expand policy.sqlite 2 engineering
npm run --silent rollout -- promote policy.sqlite 2
npm run --silent rollout -- rollback policy.sqlite 2
```

After a global installation, use `smr rollout` with the same arguments.

| Action | Effect |
| --- | --- |
| `init` | Create the store. The first policy applies to every team. |
| `stage` | Give a new revision to the listed teams. Everyone else keeps the stable policy. Only one revision can be staged at a time. |
| `expand` | Add teams to the staged revision. |
| `promote` | Make the staged revision stable for every team. |
| `rollback` | Withdraw the staged revision. If nothing is staged, restore the policy that the named stable revision replaced. |
| `status` | Show the stable revision, staged teams and last 20 changes. |

Each command prints the resulting status as JSON. A failed command prints an error code and changes nothing.

- **Changes apply on the next check.** A pending choice stops if its team's policy changed. Other teams can finish theirs. A submitted task cannot be recalled.
- **A rollback can loosen restrictions.** It restores the earlier policy in full, including anything the newer one had blocked. To keep an urgent restriction, publish a new revision instead.
- **Revision numbers are never reused.** Each new revision must be higher than every stored one, including withdrawn revisions. `expand`, `promote` and `rollback` take the revision you reviewed and stop with `STALE_REVISION` if it is no longer the active one.
- **The store must be private to one operating system user.** Run the service and rollout commands as that user. The service rejects links and files other users can access. The change history records times, actions, revisions and teams. It does not identify the operator.
- **The service denies access if it cannot read the store.** If a rollout command was killed partway through, run `status` once. SQLite then restores the last complete state.

Check a policy against sample tasks with the [policy simulator](team.md#try-the-example) before staging it. Stop rollout commands before copying the store for a backup.

## Connect a picker

Distribute the client's own credential and server CA bundle separately from the server configuration. Example client configuration for the local service, assuming the certificate covers the loopback IP address:

```json
{
  "endpoint": "https://127.0.0.1:8443",
  "caFile": "server-ca.pem",
  "certFile": "employee.pem",
  "keyFile": "employee.key",
  "organization": "northwind",
  "project": "launch"
}
```

```sh
SMR_MANAGED_CONFIG=/path/to/client.json npm run codex -- --check
SMR_MANAGED_CONFIG=/path/to/client.json npm run claude -- --check
SMR_MANAGED_CONFIG=/path/to/client.json npm run pi
```

Remove `-- --check` to open a terminal picker. In Pi, use `/smart`. Look for the managed banner and expected scope. Setting both `SMR_TEAM_CONFIG` and `SMR_MANAGED_CONFIG` stops the picker. Personal feedback is disabled in managed mode.

## Boundaries

- The service receives a client certificate and a GET request for `/v1/policy/{organization}/{project}`. It returns organization defaults, the assigned team, the requested project and the sensitivity flag. It never returns the directory. Prompt text, model IDs from the user's account and history stay out of the request.
- Checks use fresh mutually authenticated HTTPS connections with a five-second request deadline. Missing grants, invalid responses, changed certificates or applicable policy changes stop the pending selection. There is no offline fallback. A revocation after the last check cannot recall a submitted turn.
- The [picker limits](team.md) still apply. Codex and Pi check before acting. Pi checks again after switching and may leave a model selected if that last check fails. Claude Code remains a manual handoff.
- A certificate proves possession of the corresponding key. This pilot depends on the administrator issuing and protecting those keys. It does not bind a certificate to a provider account or enforce an organization-wide login. A user who controls the picker can bypass it. The separate [managed execution pilot](execution.md) checks policy at dispatch for a trusted text-only worker. Production use still needs managed credentials and an organization-controlled adapter.
