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

Run `npm run policy:serve -- /path/to/server.json` from the router root. The service reads the directory and policy for every request. Replace each file atomically and increment the policy revision on publication. Remove a member to revoke future checks. Restart the service to reload its TLS configuration. Each input file and policy response is limited to 1 MiB.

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
