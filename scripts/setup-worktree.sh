#!/bin/bash

# Sets up a worktree of this repository. After Birdwatch's scripts/setup.sh.
#   1. Copies every .env file (.env, .env.*) from the main checkout. Each
#      worktree owns its copies.
#   2. Copies .vercel/project.json, the link to the Vercel project, so
#      "vercel deploy" works from the worktree.
#   3. Links the shared git-ignored files to the main checkout's: .envs/ (deploy
#      keys and secrets), _references/ (the read-only T3 Code clone) and
#      .claude/settings.local.json (Claude Code's permission allowlist). A
#      change in one worktree is seen in all of them.
#   4. Installs with pnpm (pnpm install --frozen-lockfile).
#   5. Checks the tools, one ok or missing line each: Node, pnpm, gh, vercel.
# It sets up the checkout of the folder it runs in, so a branch older than this
# script can be set up with another checkout's copy. Running it again is safe.
# In the main checkout it only installs and checks.
#
# Usage: bash scripts/setup-worktree.sh [main_checkout_path]
#        (or: pnpm worktree:setup)
# Default source: the main checkout, the first entry of "git worktree list".

set -e

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

DEST_REPO="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [ -z "$DEST_REPO" ]; then
    echo -e "${RED}Error: run it inside a checkout of this repository.${NC}"
    exit 1
fi
MAIN_WORKTREE="$(git -C "$DEST_REPO" worktree list --porcelain 2>/dev/null | head -1 | sed 's/^worktree //')"
SOURCE_REPO="${1:-$MAIN_WORKTREE}"

echo -e "${GREEN}=== Factory Worktree Setup ===${NC}"
echo ""
echo "Source:      $SOURCE_REPO"
echo "Destination: $DEST_REPO"
echo ""

if [ -z "$SOURCE_REPO" ] || [ ! -d "$SOURCE_REPO" ]; then
    echo -e "${RED}Error: main checkout not found at ${SOURCE_REPO:-(none)}${NC}"
    echo "Usage: bash scripts/setup-worktree.sh [main_checkout_path]"
    exit 1
fi
SOURCE_REPO="$(cd "$SOURCE_REPO" && pwd -P)"

if [ "$SOURCE_REPO" = "$(cd "$DEST_REPO" && pwd -P)" ]; then
    echo -e "${YELLOW}This is the main checkout: nothing to copy or link.${NC}"
else
    # copy_file <src> <dest>
    copy_file() {
        mkdir -p "$(dirname "$2")"
        rm -f "$2"
        cp "$1" "$2"
        echo -e "  ${GREEN}✓${NC} ${2#"$DEST_REPO"/}"
    }

    # link_shared <relpath>: replaces DEST_REPO/<relpath> with a symlink to the
    # main checkout's copy. .gitignore and .vercelignore name these paths
    # without a trailing slash, so they match the symlink too. A real folder left
    # in the worktree is merged into the main checkout's first (newest file
    # wins, nothing deleted).
    link_shared() {
        local rel="$1" src="$SOURCE_REPO/$1" dest="$DEST_REPO/$1"
        if [ ! -e "$src" ]; then
            echo -e "  ${YELLOW}-${NC} $rel (the main checkout has none)"
            return
        fi
        if [ -d "$dest" ] && [ ! -L "$dest" ]; then
            rsync -a --update "$dest/" "$src/"
        fi
        rm -rf "$dest"
        mkdir -p "$(dirname "$dest")"
        ln -s "$src" "$dest"
        echo -e "  ${GREEN}✓${NC} $rel → $src"
    }

    # Every .env file outside the shared and build folders, but not .example
    # files: git brings those. .claude is skipped because Claude Code's own
    # worktrees live in .claude/worktrees/.
    echo -e "${GREEN}Copying .env files...${NC}"
    while IFS= read -r src_file; do
        copy_file "$src_file" "$DEST_REPO/${src_file#"$SOURCE_REPO"/}"
    done < <(find "$SOURCE_REPO" \
        -type d \( -name node_modules -o -name .git -o -name .envs -o -name _references -o -name .claude \
            -o -name .turbo -o -name .vercel -o -name .output -o -name .nitro -o -name .tanstack -o -name dist \) -prune \
        -o -type f \( -name ".env" -o -name ".env.*" \) ! -name "*.example" -print)

    if [ -f "$SOURCE_REPO/.vercel/project.json" ]; then
        echo ""
        echo -e "${GREEN}Copying the Vercel project link...${NC}"
        copy_file "$SOURCE_REPO/.vercel/project.json" "$DEST_REPO/.vercel/project.json"
    fi

    echo ""
    echo -e "${GREEN}Linking the shared files...${NC}"
    link_shared ".envs"
    link_shared "_references"

    # .claude/settings.local.json: Claude Code's permission allowlist (the rules
    # an "allow always" answer writes). One shared file, so an approval given in
    # any checkout holds in all of them. A missing one is made empty in the main
    # checkout, so the first approval lands in the shared file.
    if [ ! -f "$SOURCE_REPO/.claude/settings.local.json" ]; then
        mkdir -p "$SOURCE_REPO/.claude"
        printf '{\n  "permissions": {\n    "allow": []\n  }\n}\n' > "$SOURCE_REPO/.claude/settings.local.json"
    fi
    SETTINGS_DEST="$DEST_REPO/.claude/settings.local.json"
    if [ -f "$SETTINGS_DEST" ] && [ ! -L "$SETTINGS_DEST" ] && ! cmp -s "$SETTINGS_DEST" "$SOURCE_REPO/.claude/settings.local.json"; then
        mv "$SETTINGS_DEST" "$SETTINGS_DEST.local-backup"
        echo -e "  ${YELLOW}!${NC} .claude/settings.local.json differed: the worktree's copy is saved as settings.local.json.local-backup (merge its rules into the shared file by hand)"
    fi
    link_shared ".claude/settings.local.json"
fi

echo ""
echo -e "${GREEN}Installing dependencies...${NC}"
cd "$DEST_REPO"
if command -v pnpm >/dev/null 2>&1; then PNPM=(pnpm); else PNPM=(corepack pnpm); fi
"${PNPM[@]}" install --frozen-lockfile

# --- What this machine has ---------------------------------------------------
# One line each, ok or missing. Nothing here stops the setup: each line says what
# to run when something is missing.
status_line() {
    if [ "$1" = ok ]; then
        echo -e "  ${GREEN}ok${NC}       $2"
    else
        echo -e "  ${RED}missing${NC}  $2"
    fi
}

# A command with a deadline where the machine has timeout (macOS does not).
with_deadline() {
    if command -v timeout >/dev/null 2>&1; then timeout 20 "$@"; else "$@"; fi
}

echo ""
echo -e "${GREEN}Checking the tools...${NC}"

node_version="$(node --version 2>/dev/null || true)"
if node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 24 || (major === 24 && minor >= 15) ? 0 : 1)' 2>/dev/null; then
    status_line ok "Node $node_version"
else
    status_line missing "Node 24.15 or newer (found ${node_version:-none})"
fi

pnpm_wanted="$(node -p "require('$DEST_REPO/package.json').packageManager.replace(/^pnpm@/, '')" 2>/dev/null || true)"
pnpm_found="$("${PNPM[@]}" --version 2>/dev/null || true)"
if [ -n "$pnpm_wanted" ] && [ "$pnpm_found" = "$pnpm_wanted" ]; then
    status_line ok "pnpm $pnpm_found"
else
    status_line missing "pnpm $pnpm_wanted (found ${pnpm_found:-none}): run corepack enable"
fi

if command -v gh >/dev/null 2>&1 && with_deadline gh auth status >/dev/null 2>&1; then
    status_line ok "gh auth status"
else
    status_line missing "gh auth status: install the GitHub CLI and run gh auth login"
fi

if command -v vercel >/dev/null 2>&1 && vercel_user="$(with_deadline vercel whoami 2>/dev/null)" && [ -n "$vercel_user" ]; then
    status_line ok "vercel whoami ($(printf '%s' "$vercel_user" | tail -1))"
else
    status_line missing "vercel whoami: install the Vercel CLI and run vercel login"
fi

echo ""
echo -e "${GREEN}=== Setup Complete ===${NC}"
