# Contributing to Smart Model Router

Start with the [project plan](PLAN.md) and [evaluation guide](benchmark/README.md). Useful contributions include reproducible routing mistakes, new offline evaluation cases, improvements to provider verification and clearer setup instructions.

## Test a change

Fork the repository, clone your fork and create a branch from `main`. Use Node.js 22.13 or later and the OpenSSL 3 CLI. Tests need local loopback access and a writable temporary directory.

```sh
npm ci
npm run --silent verify
node dist/cli.js demo execution
npm run demo:managed
```

Verification runs the automated tests and both simulated routing catalogs. The two demos exercise managed execution, membership and policy rollouts over local HTTPS. The recorded model trials are historical. No provider login or live generation is required. For a focused test, build with `npm run build` and run a file such as `node --test test/managed-pi.test.js`.

[CI](.github/workflows/ci.yml) runs the same checks on Node.js 22.13, 24 and 26 and installs the packed archive in an empty project.

## Submit a pull request

- Explain the problem and your change. Include the commands you ran and their results.
- Add a regression test with synthetic inputs. For changes to routing rules, explain which recommendations or review decisions changed and why.
- Keep confirmation explicit. Preserve access checks, tool restrictions, verification of the actual model, and the prohibition on replaying uncertain submissions.
- Keep tests offline. Never commit credentials, employee configuration, real prompts, provider logs, local databases, policy stores, tickets or unredacted screenshots. Run live evaluations only with explicit authorization and a known quota budget.
- Check `git diff --check` and review staged files before committing. Keep generated build output out of pull requests.

For a security concern, follow the [security policy](SECURITY.md).

Contributions are covered by the repository's [MIT license](LICENSE).
