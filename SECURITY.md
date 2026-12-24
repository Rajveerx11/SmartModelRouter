# Security policy

## Report a vulnerability

Use **Report a vulnerability** on the repository's Security tab if it is available. Otherwise open an issue that only asks for a private contact, without any details. Include the version from `smr --version`, the steps and the impact when you report privately. Never include credentials, real prompts or local databases.

Fixes go into the latest release. Older versions are not patched.

## What the router protects

- It never reads or stores provider credentials in personal mode. Your existing CLI stays signed in and does the work.
- It sends nothing without a confirmed model choice, and never repeats an uncertain submission.
- Local history leaves out prompts, answers and account details. It keeps trait names and [words from a fixed list](src/signals.ts). The file is readable only by your OS user.
- Learning cannot remove a review, change an access rule or offer an ineligible model.

## What it does not protect

- A suggestion is not permission. Review flags come from wording and can miss a risky request, so keep the approvals in your harness.
- A checker set with `SMR_VERIFIER` runs as your user with your permissions. Use only checkers you trust.
- Anyone who can write to your account's files can change the local history and so influence suggestions.
- Policy-only team mode runs on the employee's computer and can be bypassed. Use [managed execution](docs/execution.md) for enforcement.
