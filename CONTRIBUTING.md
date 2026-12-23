# Contributing

This repository uses a small, repeatable loop built around OpenSpec, GitHub Issues, branches, pull requests, and GitHub Actions. You do not need to be an experienced developer to follow it; the commands below are the day-to-day workflow.

## Mental model

- `main` is the working branch. It should always pass `bun run check`.
- An **OpenSpec change** describes planned behavior before code is written. Planning artifacts must be merged to `main` before implementation starts.
- A **GitHub issue** is one small unit of work. Issues created from OpenSpec tasks link back to the change.
- A **branch** is your workspace for one issue.
- A **pull request (PR)** runs CI and reviews the change before it enters `main`.
- Merging uses **squash merge**, so each PR becomes one commit on `main` and the PR title becomes the commit subject.

The flow is:

```text
OpenSpec plan -> issue -> branch -> commits -> PR -> CI -> squash merge -> archive when done
```

## Before you start

1. Run the local setup script once. It installs dependencies, configures the Git hooks, and checks the required tools.

   ```bash
   ./scripts/setup-dev.sh
   ```

2. Authenticate the GitHub CLI if you have not already:

   ```bash
   gh auth login
   gh auth status
   ```

3. If repository settings have not been applied yet, follow [One-time GitHub setup](docs/development.md#one-time-github-setup).

## OpenSpec first

Behavior changes start with an OpenSpec change, not with code.

- Use the OpenSpec workflow to create or update a change: proposal, specs, design, ADR review, and tasks. Keep planning artifacts in a PR and merge them to `main` before implementation begins.
- Implementation follows the approved tasks in `openspec/changes/<change>/tasks.md`. Mark a task `- [x]` only when its specified behavior is fully implemented and tested.
- Verify and archive a change only after the implementation PR is merged into `main`. Archive from `main`, never from a feature branch.
- Repository-only changes such as CI, tooling, and documentation do not need a behavior change, but should still use an issue and a PR.

If you work with an AI coding agent, point it at the relevant issue, OpenSpec change, and `AGENTS.md`. Review its diff before committing or pushing.

## Step-by-step development loop

### 1. Pick or create an issue

List open issues:

```bash
gh issue list --state open
```

Create an issue from the browser templates with:

```bash
gh issue create --web
```

Or create one directly with the CLI:

```bash
gh issue create \
  --title "task: confine requests to the shared folder" \
  --label "task,area: helper" \
  --body "Implements OpenSpec tasks 2.1 from add-http-file-server. See openspec/changes/add-http-file-server/tasks.md for acceptance criteria."
```

Keep the issue focused on one deliverable. For a large OpenSpec change, create one issue per task group or split a task group into smaller issues.

### 2. Create a linked branch

Replace `12` with the issue number:

```bash
gh issue develop 12 --checkout --name feat/12-path-confinement
```

`gh issue develop` creates the branch from `main` on the remote, links it to the issue, and checks it out locally. Use a lowercase kebab-case name with the issue number and a prefix from this table:

| Prefix | Use for |
| --- | --- |
| `feat` | New behavior or capability |
| `fix` | Bug fixes |
| `docs` | Documentation only |
| `refactor` | Code restructuring without behavior changes |
| `test` | Test-only changes |
| `chore` | Maintenance, dependencies, or tooling |
| `ci` | GitHub Actions and workflow changes |

If there is no issue (for example, a tiny documentation fix), create a branch with `git switch -c <type>/<short-description>`.

### 3. Make focused changes

- Work in small steps. Keep each PR small enough to review in one sitting.
- Add or update tests for behavior changes.
- Update documentation, ADRs, or OpenSpec artifacts when behavior or decisions change.
- Run the full local checks before committing:

  ```bash
  bun run check
  ```

  Use `bun run format` to auto-format JavaScript, TypeScript, JSON, and Markdown before running the checks.

- Commit with [Conventional Commits](https://www.conventionalcommits.org/) messages:

  ```bash
  git add <files>
  git commit -m "feat(helper): confine requests to the shared folder"
  ```

The repository hooks check the commit subject format and run lint before each commit, and run `bun run check` before each push. CI remains the authoritative check, so never use `--no-verify` to bypass a failure you have not fixed.

### 4. Push and open a pull request

```bash
git push -u origin HEAD
gh pr create --web
```

The browser form uses the repository's [pull request template](.github/pull_request_template.md). You can also create the PR non-interactively:

```bash
gh pr create \
  --title "feat(helper): confine requests to the shared folder" \
  --body "Closes #12

Implements OpenSpec tasks 2.1 and 2.4 from add-http-file-server."
```

Use a Conventional Commits title for the PR, because squash merge uses the PR title as the commit on `main`. Link the issue with `Closes #12` or `Fixes #12` so GitHub closes it when the PR merges.

### 5. Watch CI and respond to feedback

```bash
gh pr checks --watch
gh pr view --web
```

Fix failures by committing and pushing to the same branch; the PR updates automatically. If `main` has moved ahead and the PR must be up to date, run:

```bash
gh pr update-branch
```

Or merge `origin/main` into your branch and push. Keep all review conversations resolved.

### 6. Merge and clean up

Once the required checks pass:

```bash
gh pr merge --squash --delete-branch
git switch main
git pull --ff-only
```

If the local branch still exists, remove it with `git branch -D <branch-name>`.

### 7. Finish the issue and OpenSpec change

- `Closes #12` closes the linked issue automatically when the PR merges.
- If you are implementing an OpenSpec change, verify the completed work and archive the change from `main` after the implementation is merged. See the repository's OpenSpec skills in `.agents/skills/` for the archive workflow.

## Conventional Commits

Commit subjects and PR titles use this format:

```text
<type>(optional scope): <summary>
```

| Type | Meaning |
| --- | --- |
| `feat` | A new capability or user-visible behavior |
| `fix` | A bug fix |
| `docs` | Documentation changes |
| `style` | Formatting or whitespace only |
| `refactor` | Code restructuring without behavior changes |
| `perf` | Performance improvements |
| `test` | Adding or updating tests |
| `build` | Build system or dependency changes |
| `ci` | CI configuration changes |
| `chore` | Routine maintenance |
| `revert` | Reverting a previous change |

Common scopes in this repository are `helper`, `desktop`, `web-ui`, `ci`, `docs`, and `deps`. Add `!` before the colon for a breaking change, for example `feat(desktop)!: change startup options`.

## Labels

The repository keeps GitHub's default labels (`bug`, `enhancement`, `documentation`, `question`, `good first issue`, `help wanted`, and so on) and adds a small set of workflow labels:

| Label | Use for |
| --- | --- |
| `task` | A planned implementation task, usually from an OpenSpec change |
| `area: desktop` | GJS, GTK4, libadwaita desktop app |
| `area: helper` | Bun HTTP helper process |
| `area: web-ui` | Browser client UI assets |
| `area: docs` | README, CONTRIBUTING, docs, ADRs |
| `area: workflow` | Build, CI, tooling, and repository workflow |
| `dependencies` | Dependency updates from Dependabot |

Run `./scripts/setup-github.sh` once to create or update these labels.

## Working with AI coding agents

Coding agents follow the repository instructions in `AGENTS.md`. When working with an agent:

- Give it the issue number and relevant OpenSpec change and tasks.
- Ask it to run `bun run check` before finishing.
- Review the full diff yourself.
- Agents must ask before committing, pushing, creating branches, or merging; use this same issue and PR loop for their changes.

## What not to do

- Do not push directly to `main`; the branch ruleset requires a pull request and passing checks.
- Do not force-push `main` or delete `main`.
- Do not commit `build/` output, `node_modules/`, logs, or secrets.
- Do not mark an OpenSpec task complete when it is only partially implemented.
- Do not silently change behavior specified in an approved OpenSpec change; update the change artifacts first.
