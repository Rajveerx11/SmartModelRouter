# Changelog

Versions before 1.0 may change the API between minor releases.

## 0.3.0 · 24 December 2026

### Package

- The package is now `@rajveerx11/smart-model-router`. Update your imports and uninstall `smart-model-router` before installing this version.

### Learning

- Failed checks teach the router which task traits a lighter model struggles with. Lessons carry over to new wording and fade when they stop being true.
- The router can single out words from a fixed list when they explain failures that no known trait covers.
- Traits that only cause trouble together get their own lesson.
- Plain tasks retry the lighter default after eight results on other models, instead of leaving it for up to 90 days.
- `smr lessons HARNESS` lists what the router has learned.

### Routing

- Policy `rules-12` sees past misleading wording and flags quiet consequences, such as clearing out records or agreeing to terms, for review.

### Reliability

- `smr route` still answers from the rules when local history is damaged, busy or unreadable. It returns a null ticket and explains why on stderr.
- `smr feedback reset --confirm` sets a damaged history file aside and starts again.
- The history file is readable only by its owner, and deleted rows are overwritten.
- Version 0.2.0 can share a history file with this version.
- Errors from `route`, `outcome`, `outcomes`, `verify` and `lessons` include a specific `code`.
- `smr --help`, `smr --version` and `smr doctor` are new.
- On Node.js 22, the SQLite warning no longer appears ahead of JSON errors.

### Teams

- Administrators can stage a policy for selected teams, then expand, promote or roll it back.
- Managed Pi accepts a pending service tier from ChatGPT and still requires the standard tier at completion.

## 0.2.0

- Pickers for Codex, Claude Code and Pi, local learning from checks and ratings, team policies and managed execution.
