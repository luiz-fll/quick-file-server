#!/usr/bin/env bash
set -euo pipefail

if ! command -v gh >/dev/null 2>&1; then
  echo "GitHub CLI (gh) is required. Install it from https://cli.github.com/ and try again." >&2
  exit 1
fi

if ! gh auth status >/dev/null 2>&1; then
  echo "GitHub CLI is not authenticated. Run 'gh auth login' and try again." >&2
  exit 1
fi

repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
default_branch="$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name)"

if [ "$default_branch" != "main" ]; then
  cat >&2 <<EOF
The default branch is "$default_branch", but this script expects "main".

Rename it once before running this script:
  git branch -m $default_branch main
  git push -u origin main
  gh repo edit --default-branch main
  git push origin --delete $default_branch
  git fetch --prune
EOF
  exit 1
fi

echo "Configuring repository settings for $repo..."
gh api --method PATCH "repos/$repo" \
  -F allow_squash_merge=true \
  -F allow_merge_commit=false \
  -F allow_rebase_merge=false \
  -F allow_auto_merge=true \
  -F allow_update_branch=true \
  -F delete_branch_on_merge=true \
  -F has_wiki=false \
  >/dev/null

create_label() {
  local name="$1"
  local color="$2"
  local description="$3"
  gh label create "$name" --color "$color" --description "$description" --force >/dev/null
}

echo "Creating or updating labels..."
create_label "task" "1D76DB" "Planned implementation task, usually from an OpenSpec change"
create_label "area: desktop" "5319E7" "GJS, GTK4, and libadwaita desktop app"
create_label "area: helper" "0E8A16" "Bun HTTP helper process"
create_label "area: web-ui" "006B75" "Browser client UI assets"
create_label "area: docs" "0075CA" "README, CONTRIBUTING, docs, and ADRs"
create_label "area: workflow" "FBCA04" "Build, CI, tooling, and repository workflow"
create_label "dependencies" "0366D6" "Dependency updates from Dependabot"

ruleset_payload() {
  cat <<'JSON'
{
  "name": "Protect main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": {
    "ref_name": {
      "include": ["refs/heads/main"],
      "exclude": []
    }
  },
  "rules": [
    {
      "type": "deletion"
    },
    {
      "type": "non_fast_forward"
    },
    {
      "type": "required_linear_history"
    },
    {
      "type": "pull_request",
      "parameters": {
        "allowed_merge_methods": ["squash"],
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_approving_review_count": 0,
        "required_review_thread_resolution": true
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [
          {
            "context": "lint",
            "integration_id": 15368
          },
          {
            "context": "helper",
            "integration_id": 15368
          },
          {
            "context": "gjs",
            "integration_id": 15368
          },
          {
            "context": "flatpak",
            "integration_id": 15368
          }
        ]
      }
    }
  ]
}
JSON
}

ruleset_id="$(gh api "repos/$repo/rulesets" --jq '.[] | select(.name == "Protect main") | .id' | head -n 1)"

if [ -n "$ruleset_id" ]; then
  echo "Updating branch ruleset 'Protect main'..."
  ruleset_payload | gh api --method PUT "repos/$repo/rulesets/$ruleset_id" --input - >/dev/null
else
  echo "Creating branch ruleset 'Protect main'..."
  ruleset_payload | gh api --method POST "repos/$repo/rulesets" --input - >/dev/null
fi

echo
echo "GitHub repository settings are up to date for $repo."
