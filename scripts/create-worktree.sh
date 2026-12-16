#!/bin/bash

# Git-worktree creator. After Birdwatch's scripts/create-worktree.sh.
#
# Takes the worktree's name, branch, base and folder as flags, and in a terminal
# prompts for each one not given; outside a terminal, or with --yes, a missing
# flag takes its default, and --name is required. Then:
#   1. Creates the git worktree (a new branch off the base, or checks out an
#      existing branch). The base defaults to origin/main, fetched first: a
#      branch goes into dev and then into main by pull request, so it starts
#      from main and carries none of dev's merge commits.
#   2. Runs scripts/setup-worktree.sh inside it (copies the env files, links the
#      shared files, installs with pnpm). A branch older than that script is
#      set up with this checkout's copy.
#
# It refuses a folder on tmpfs: /tmp on the dev box is RAM.
#
# Usage: bash scripts/create-worktree.sh [--name <name>] [--branch <branch>]
#            [--base <commit or branch>] [--dir <folder>] [--yes]
#        (or: pnpm worktree <flags>)
#   --name    lowercase letters, digits and hyphens, starting with a letter
#   --branch  default feat/<name>; an existing branch is checked out
#   --base    default origin/main; only used for a new branch
#   --dir     default ../factory-<name>, beside the main checkout
#   --yes     no questions: a missing flag takes its default, and no confirmation

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

usage() {
    echo "Usage: bash scripts/create-worktree.sh [--name <name>] [--branch <branch>] [--base <commit or branch>] [--dir <folder>] [--yes]"
    exit 2
}

WT_NAME=""
WT_BRANCH=""
WT_BASE=""
WT_DIR=""
YES=false
while [ $# -gt 0 ]; do
    case "$1" in
        --name | --branch | --base | --dir)
            [ $# -ge 2 ] || { echo -e "${RED}Error: $1 needs a value.${NC}"; usage; }
            case "$1" in
                --name) WT_NAME="$2" ;;
                --branch) WT_BRANCH="$2" ;;
                --base) WT_BASE="$2" ;;
                --dir) WT_DIR="$2" ;;
            esac
            shift 2
            ;;
        --yes) YES=true; shift ;;
        -h | --help) usage ;;
        *) echo -e "${RED}Error: unknown argument $1.${NC}"; usage ;;
    esac
done

# Prompts only in a terminal, and never with --yes.
INTERACTIVE=false
if [ -t 0 ] && [ "$YES" = false ]; then INTERACTIVE=true; fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
THIS_REPO="$(dirname "$SCRIPT_DIR")"

# Main worktree = first entry of `git worktree list`. Branch/worktree ops run
# from there so this works no matter which worktree you invoke it from.
MAIN_WORKTREE="$(git -C "$THIS_REPO" worktree list --porcelain 2>/dev/null | head -1 | sed 's/^worktree //')"
if [ -z "$MAIN_WORKTREE" ]; then
    echo -e "${RED}Error: not inside a git repository.${NC}"
    exit 1
fi

# Read a value with a default. Usage: prompt VAR "Question" "default"
prompt() {
    local __var="$1" __question="$2" __default="$3" __reply
    if [ -n "$__default" ]; then
        read -r -p "$(printf "%b%s%b [%s]: " "$GREEN" "$__question" "$NC" "$__default")" __reply
        __reply="${__reply:-$__default}"
    else
        read -r -p "$(printf "%b%s%b: " "$GREEN" "$__question" "$NC")" __reply
    fi
    printf -v "$__var" '%s' "$__reply"
}

valid_name() {
    [[ "$1" =~ ^[a-z][a-z0-9-]{0,30}$ ]]
}
NAME_RULE="Use lowercase letters, digits, hyphens; start with a letter; max 31 chars."

echo -e "${GREEN}=== Create Worktree ===${NC}"
echo ""

# 1. Worktree name.
if [ -n "$WT_NAME" ]; then
    if ! valid_name "$WT_NAME"; then
        echo -e "${RED}Error: invalid name $WT_NAME. $NAME_RULE${NC}"
        exit 1
    fi
elif [ "$INTERACTIVE" = true ]; then
    while true; do
        prompt WT_NAME "Worktree name (e.g. chat-fix)" ""
        if [ -z "$WT_NAME" ]; then
            echo -e "${RED}  Name is required.${NC}"; continue
        fi
        if ! valid_name "$WT_NAME"; then
            echo -e "${RED}  Invalid name. $NAME_RULE${NC}"; continue
        fi
        break
    done
else
    echo -e "${RED}Error: --name is required outside a terminal or with --yes.${NC}"
    usage
fi

# 2. Branch (default feat/<name>).
if [ -z "$WT_BRANCH" ]; then
    if [ "$INTERACTIVE" = true ]; then
        prompt WT_BRANCH "Branch name" "feat/$WT_NAME"
    else
        WT_BRANCH="feat/$WT_NAME"
    fi
fi

# 3. Base to start a NEW branch from (ignored if the branch exists). The
#    default is origin/main. Both environment branches are fetched now, so a
#    typed origin/dev is fresh too. A branch name typed here starts from
#    origin's copy, fetched again below.
git -C "$MAIN_WORKTREE" fetch origin main dev --quiet 2>/dev/null \
    || echo -e "${YELLOW}  Could not fetch main and dev; using origin's last known state.${NC}"
if [ -z "$WT_BASE" ]; then
    if [ "$INTERACTIVE" = true ]; then
        prompt WT_BASE "Base (for new branches: a commit or a branch)" "origin/main"
    else
        WT_BASE="origin/main"
    fi
fi

# 4. Location (default sibling ../factory-<name>).
DEFAULT_DIR="$(dirname "$MAIN_WORKTREE")/factory-$WT_NAME"
if [ -z "$WT_DIR" ]; then
    if [ "$INTERACTIVE" = true ]; then
        prompt WT_DIR "Worktree location" "$DEFAULT_DIR"
    else
        WT_DIR="$DEFAULT_DIR"
    fi
fi
# A relative folder means the one the command started in (pnpm starts the
# script in the checkout's root and keeps that folder in INIT_CWD).
case "$WT_DIR" in
    /*) ;;
    *) WT_DIR="${INIT_CWD:-$PWD}/$WT_DIR" ;;
esac

if [ -e "$WT_DIR" ]; then
    echo -e "${RED}Error: $WT_DIR already exists.${NC}"
    exit 1
fi

# Refuse a folder on tmpfs (RAM) before anything is made: the folder does not
# exist yet, so its nearest existing parent decides.
EXISTING_PARENT="$WT_DIR"
while [ ! -d "$EXISTING_PARENT" ]; do EXISTING_PARENT="$(dirname "$EXISTING_PARENT")"; done
if [ "$(uname -s)" = Linux ] && [ "$(stat -f -c %T "$EXISTING_PARENT" 2>/dev/null)" = tmpfs ]; then
    echo -e "${RED}Error: $WT_DIR is on tmpfs (RAM), which fills up fast. Make the worktree beside the main checkout (the default --dir).${NC}"
    exit 1
fi

# Confirm.
echo ""
echo -e "${YELLOW}About to create:${NC}"
echo "  Name:     $WT_NAME"
echo "  Branch:   $WT_BRANCH"
echo "  Location: $WT_DIR"
if git -C "$MAIN_WORKTREE" show-ref --verify --quiet "refs/heads/$WT_BRANCH"; then
    echo "  (branch exists — it will be checked out)"
else
    echo "  (new branch off $WT_BASE)"
fi
echo ""
if [ "$INTERACTIVE" = true ]; then
    read -r -p "Proceed? [Y/n] " CONFIRM
    CONFIRM="${CONFIRM:-Y}"
    if ! [[ "$CONFIRM" =~ ^[Yy] ]]; then
        echo -e "${YELLOW}Aborted.${NC}"
        exit 0
    fi
fi

echo ""
echo -e "${GREEN}Creating git worktree...${NC}"
if git -C "$MAIN_WORKTREE" show-ref --verify --quiet "refs/heads/$WT_BRANCH"; then
    git -C "$MAIN_WORKTREE" worktree add "$WT_DIR" "$WT_BRANCH"
else
    # A branch name starts from origin's copy, fetched now (the local branch may
    # be days behind), and the new branch tracks nothing: a pull would merge
    # the base's later work into it.
    if git -C "$MAIN_WORKTREE" ls-remote --exit-code origin "refs/heads/$WT_BASE" >/dev/null 2>&1; then
        git -C "$MAIN_WORKTREE" fetch origin "$WT_BASE" --quiet
        WT_BASE="origin/$WT_BASE"
    fi
    git -C "$MAIN_WORKTREE" worktree add --no-track -b "$WT_BRANCH" "$WT_DIR" "$WT_BASE"
fi

echo ""
echo -e "${GREEN}Running setup (env files, shared files, dependencies)...${NC}"
# The worktree's own setup script, or this checkout's when its branch has none
# (a branch older than the script).
SETUP="$WT_DIR/scripts/setup-worktree.sh"
[ -f "$SETUP" ] || SETUP="$SCRIPT_DIR/setup-worktree.sh"
(cd "$WT_DIR" && bash "$SETUP")

echo ""
echo -e "${GREEN}=== Worktree ready ===${NC}"
echo "  cd $WT_DIR"
