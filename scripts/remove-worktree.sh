#!/bin/bash

# Interactive git-worktree remover — companion to create-worktree.sh. After
# Birdwatch's scripts/remove-worktree.sh.
#
# Lists every worktree except the main one and lets you pick one or several
# ("3", "1 4 7", "1,4,7", "2-5", "all"). After a single confirmation, each
# picked worktree is:
#   1. Unregistered from git (handles dirty, locked, and already-deleted
#      folders).
#   2. Deleted from disk, if anything is left behind.
# A worktree that fails to remove is reported and the rest carry on. At the
# end it optionally deletes the removed worktrees' local branches.
#
# --merged picks for you: every worktree whose branch is merged into
# origin/dev or origin/main (fetched first) and that has no uncommitted change
# and no lock. A branch with no commit of its own yet (its tip is on that
# branch's first-parent line, such as one just made from origin/main) is not
# merged.
#
# Usage: bash scripts/remove-worktree.sh [--merged]
#        (or: pnpm worktree:remove [--merged])

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

MERGED=false
for arg in "$@"; do
    case "$arg" in
        --merged) MERGED=true ;;
        *)
            echo -e "${RED}Error: unknown argument $arg.${NC}"
            echo "Usage: bash scripts/remove-worktree.sh [--merged]"
            exit 2
            ;;
    esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
THIS_REPO="$(dirname "$SCRIPT_DIR")"

# Branches that must never be deleted, even if their worktree is removed.
PROTECTED_BRANCHES=("main" "dev")

# Main worktree = first entry of `git worktree list`. All git ops run from
# there so this works no matter which worktree you invoke it from — and the
# main worktree itself is never offered for removal.
MAIN_WORKTREE="$(git -C "$THIS_REPO" worktree list --porcelain 2>/dev/null | head -1 | sed 's/^worktree //')"
if [ -z "$MAIN_WORKTREE" ]; then
    echo -e "${RED}Error: not inside a git repository.${NC}"
    exit 1
fi

branch_is_protected() {
    local p
    for p in "${PROTECTED_BRANCHES[@]}"; do
        if [ "$1" = "$p" ]; then return 0; fi
    done
    return 1
}

# --- Parse `git worktree list --porcelain` into parallel arrays ------------
WT_PATHS=()
WT_BRANCHES=()   # short branch name, or "(detached)"
WT_LOCKED=()     # yes/no

cur_path=""
cur_branch=""
cur_locked="no"

flush_entry() {
    if [ -n "$cur_path" ] && [ "$cur_path" != "$MAIN_WORKTREE" ]; then
        WT_PATHS+=("$cur_path")
        WT_BRANCHES+=("${cur_branch:-(detached)}")
        WT_LOCKED+=("$cur_locked")
    fi
    cur_path=""
    cur_branch=""
    cur_locked="no"
}

while IFS= read -r line; do
    case "$line" in
        worktree\ *) cur_path="${line#worktree }" ;;
        branch\ *)   cur_branch="${line#branch refs/heads/}" ;;
        locked*)     cur_locked="yes" ;;
        "")          flush_entry ;;
    esac
done < <(git -C "$MAIN_WORKTREE" worktree list --porcelain; echo)
flush_entry

COUNT=${#WT_PATHS[@]}
if [ "$COUNT" -eq 0 ]; then
    echo -e "${YELLOW}No removable worktrees found (only the main worktree exists).${NC}"
    exit 0
fi

# --- Pick worktrees ---------------------------------------------------------
echo -e "${GREEN}=== Remove Worktrees ===${NC}"
echo ""
echo "  Main worktree (protected): $MAIN_WORKTREE"
echo ""

list_worktrees() {
    local i=0 flags
    while [ "$i" -lt "$COUNT" ]; do
        flags=""
        if [ ! -d "${WT_PATHS[$i]}" ]; then flags="$flags (folder missing)"; fi
        if [ "${WT_LOCKED[$i]}" = "yes" ]; then flags="$flags (locked)"; fi
        printf "  %2d) %-55s [%s]%s\n" "$((i + 1))" "${WT_PATHS[$i]}" "${WT_BRANCHES[$i]}" "$flags"
        i=$((i + 1))
    done
}

# parse_selection <input> — fills PICKED with 0-based indices (ascending, no
# duplicates) from tokens like "3", "1 4 7", "1,4,7", "2-5", "all". Returns
# non-zero if any token is invalid or nothing was picked.
parse_selection() {
    local tokens=() marks=() token lo hi n
    read -r -a tokens <<< "${1//,/ }"
    PICKED=()
    for token in "${tokens[@]}"; do
        case "$token" in
            [aA] | [aA][lL][lL])
                lo=1; hi=$COUNT ;;
            *-*)
                lo="${token%%-*}"; hi="${token#*-}" ;;
            *)
                lo="$token"; hi="$token" ;;
        esac
        [[ "$lo" =~ ^[0-9]+$ && "$hi" =~ ^[0-9]+$ ]] || return 1
        # 10# forces base-10 so a zero-padded "08" doesn't trip octal parsing.
        lo=$((10#$lo)); hi=$((10#$hi))
        if [ "$lo" -lt 1 ] || [ "$hi" -gt "$COUNT" ] || [ "$lo" -gt "$hi" ]; then
            return 1
        fi
        for ((n = lo; n <= hi; n++)); do marks[n - 1]=1; done
    done
    for ((n = 0; n < COUNT; n++)); do
        if [ "${marks[n]}" = "1" ]; then PICKED+=("$n"); fi
    done
    [ "${#PICKED[@]}" -gt 0 ]
}

# merged_into <sha> — prints the environment branch that merged a branch whose
# tip is <sha>, or nothing. Merged: an ancestor of origin/<env>, but not on its
# first-parent line, where a branch with no commit of its own yet sits.
ENV_BRANCHES=("dev" "main")
FIRST_PARENTS_DIR=""
merged_into() {
    local env
    for env in "${ENV_BRANCHES[@]}"; do
        git -C "$MAIN_WORKTREE" rev-parse --verify --quiet "refs/remotes/origin/$env" >/dev/null || continue
        git -C "$MAIN_WORKTREE" merge-base --is-ancestor "$1" "origin/$env" 2>/dev/null || continue
        if [ ! -f "$FIRST_PARENTS_DIR/$env" ]; then
            git -C "$MAIN_WORKTREE" rev-list --first-parent "origin/$env" > "$FIRST_PARENTS_DIR/$env"
        fi
        grep -qxF "$1" "$FIRST_PARENTS_DIR/$env" && continue
        echo "$env"
        return
    done
}

# pick_merged — fills PICKED with the worktrees whose branches are merged, and
# says why each other worktree is left alone.
pick_merged() {
    local i branch sha env why
    git -C "$MAIN_WORKTREE" fetch origin "${ENV_BRANCHES[@]}" --quiet 2>/dev/null \
        || echo -e "${YELLOW}  Could not fetch the environment branches; using origin's last known state.${NC}"
    FIRST_PARENTS_DIR="$(mktemp -d)"
    trap 'rm -rf "$FIRST_PARENTS_DIR"' EXIT
    PICKED=()
    for ((i = 0; i < COUNT; i++)); do
        branch="${WT_BRANCHES[$i]}"
        why=""
        if [ "$branch" = "(detached)" ]; then
            why="no branch"
        elif branch_is_protected "$branch"; then
            why="an environment branch"
        elif [ ! -d "${WT_PATHS[$i]}" ]; then
            why="folder missing (pick it without --merged)"
        elif [ "${WT_LOCKED[$i]}" = "yes" ]; then
            why="locked"
        elif [ -n "$(git -C "${WT_PATHS[$i]}" --no-optional-locks status --porcelain 2>/dev/null)" ]; then
            why="uncommitted changes"
        else
            sha="$(git -C "$MAIN_WORKTREE" rev-parse --verify --quiet "refs/heads/$branch^{commit}")" || sha=""
            env=""
            if [ -n "$sha" ]; then env="$(merged_into "$sha")"; fi
            if [ -n "$env" ]; then
                PICKED+=("$i")
                printf "  merged into %-8s %s  [%s]\n" "$env" "${WT_PATHS[$i]}" "$branch"
                continue
            fi
            why="not merged"
        fi
        printf "  kept (%s): %s  [%s]\n" "$why" "${WT_PATHS[$i]}" "$branch"
    done
    [ "${#PICKED[@]}" -gt 0 ]
}

if [ "$MERGED" = true ]; then
    if ! pick_merged; then
        echo ""
        echo -e "${YELLOW}No worktree has a merged branch.${NC}"
        exit 0
    fi
else
    list_worktrees
    echo ""
    echo "  Pick one or more: 3 | 1 4 7 | 1,4,7 | 2-5 | all"
    while true; do
        read -r -p "$(printf "%bSelect worktree(s) to remove%b [1-%d, all, q to quit]: " "$GREEN" "$NC" "$COUNT")" SEL || SEL="q"
        if [[ "$SEL" =~ ^[[:space:]]*[qQ][[:space:]]*$ ]]; then
            echo -e "${YELLOW}Aborted.${NC}"
            exit 0
        fi
        if parse_selection "$SEL"; then
            break
        fi
        echo -e "${RED}  Invalid selection.${NC}"
    done
fi

# --- Check each pick --------------------------------------------------------
PWD_PHYS="$(pwd -P)"

# standing_inside <path> — true if this shell is inside <path>. Removing it
# would fail in git, and a forced rm would pull the floor out from under the
# shell. $PWD is the logical path (symlinks preserved) while git records the
# physical one, so compare both forms.
standing_inside() {
    local phys="" target
    if [ -d "$1" ]; then
        phys="$(cd "$1" 2>/dev/null && pwd -P)" || phys=""
    fi
    for target in "$1" "$phys"; do
        [ -z "$target" ] && continue
        case "$PWD/" in "$target"/*) return 0 ;; esac
        case "$PWD_PHYS/" in "$target"/*) return 0 ;; esac
    done
    return 1
}

# worktrees_inside <path> — prints every registered worktree nested inside
# <path> (the main worktree included). Read live from git, so a nested
# worktree removed earlier in this run no longer counts.
worktrees_inside() {
    git -C "$MAIN_WORKTREE" worktree list --porcelain | sed -n 's/^worktree //p' |
        while IFS= read -r p; do
            case "$p/" in "$1"/?*) echo "$p" ;; esac
        done
}

is_picked() {
    local j
    for j in "${PICKED[@]}"; do
        if [ "${WT_PATHS[$j]}" = "$1" ]; then return 0; fi
    done
    return 1
}

# skip_reason <idx> — prints why this pick can't be removed, or nothing.
# A nested worktree that is picked too is fine: it is removed first.
skip_reason() {
    local path="${WT_PATHS[$1]}" inner
    if standing_inside "$path"; then
        echo "you are currently inside it — cd out of it first"
        return
    fi
    while IFS= read -r inner; do
        if [ -n "$inner" ] && ! is_picked "$inner"; then
            echo "worktree $inner is nested inside it — remove that one first (or pick it too)"
            return
        fi
    done < <(worktrees_inside "$path")
}

TODO=()          # indices to remove
SKIPPED=()       # indices refused by the checks above
SKIP_REASONS=()  # sparse, keyed by index
WT_DIRTY=()      # sparse, keyed by index: count of uncommitted / untracked entries
for idx in "${PICKED[@]}"; do
    reason="$(skip_reason "$idx")"
    if [ -n "$reason" ]; then
        SKIPPED+=("$idx")
        SKIP_REASONS[idx]="$reason"
        continue
    fi
    # Only checkable if the folder still exists.
    dirty=0
    if [ -d "${WT_PATHS[$idx]}" ]; then
        dirty=$(git -C "${WT_PATHS[$idx]}" status --porcelain 2>/dev/null | wc -l)
    fi
    WT_DIRTY[idx]=$((dirty))
    TODO+=("$idx")
done

# Deepest path first, so a nested worktree goes before the one containing it.
if [ "${#TODO[@]}" -gt 1 ]; then
    SORTED=()
    while IFS=$'\t' read -r _ idx; do
        SORTED+=("$idx")
    done < <(for idx in "${TODO[@]}"; do printf '%d\t%d\n' "${#WT_PATHS[$idx]}" "$idx"; done | sort -k1,1rn -k2,2n)
    TODO=("${SORTED[@]}")
fi

# --- Confirm ----------------------------------------------------------------
describe() {
    printf "  %2d) %s  [%s]\n" "$(($1 + 1))" "${WT_PATHS[$1]}" "${WT_BRANCHES[$1]}"
}

if [ "${#SKIPPED[@]}" -gt 0 ]; then
    echo ""
    echo -e "${RED}Skipped:${NC}"
    for idx in "${SKIPPED[@]}"; do
        describe "$idx"
        echo "      ${SKIP_REASONS[idx]}"
    done
fi

if [ "${#TODO[@]}" -eq 0 ]; then
    echo ""
    echo -e "${YELLOW}Nothing left to remove.${NC}"
    exit 1
fi

NOUN="worktree"
if [ "${#TODO[@]}" -gt 1 ]; then NOUN="worktrees"; fi

echo ""
echo -e "${YELLOW}About to remove ${#TODO[@]} ${NOUN}:${NC}"
for idx in "${TODO[@]}"; do
    describe "$idx"
    if [ ! -d "${WT_PATHS[$idx]}" ]; then
        echo "      folder already missing — only the git registration will be cleaned up"
    fi
    if [ "${WT_DIRTY[idx]}" -gt 0 ]; then
        echo -e "      ${RED}${WT_DIRTY[idx]} uncommitted change(s) / untracked file(s) will be LOST${NC}"
    fi
    if [ "${WT_LOCKED[$idx]}" = "yes" ]; then
        echo -e "      ${YELLOW}locked — it will be unlocked first${NC}"
    fi
done
echo ""
read -r -p "Remove ${#TODO[@]} ${NOUN}? [y/N] " CONFIRM || CONFIRM="n"
if ! [[ "$CONFIRM" =~ ^[Yy] ]]; then
    echo -e "${YELLOW}Aborted.${NC}"
    exit 0
fi

# --- Remove -----------------------------------------------------------------
# remove_worktree <idx> — returns non-zero (after saying why) if the worktree
# could not be removed; the caller moves on to the next one. It runs as an
# `if` condition, where set -e is off, so every step checks its own result.
remove_worktree() {
    local path="${WT_PATHS[$1]}" locked="${WT_LOCKED[$1]}" inner force_rm

    # Re-checked live: a nested pick that failed earlier would otherwise be
    # swept away by this worktree's rm -rf, leaving a broken registration.
    inner="$(worktrees_inside "$path" | head -1)"
    if [ -n "$inner" ]; then
        echo -e "${RED}  Worktree $inner is still nested inside it — skipped.${NC}"
        return 1
    fi

    if [ "$locked" = "yes" ]; then
        git -C "$MAIN_WORKTREE" worktree unlock "$path" || return 1
    fi

    if [ "${WT_DIRTY[$1]}" -gt 0 ] || [ ! -d "$path" ]; then
        # --force covers dirty trees and registrations whose folder is gone.
        git -C "$MAIN_WORKTREE" worktree remove --force "$path" || return 1
    elif ! git -C "$MAIN_WORKTREE" worktree remove "$path"; then
        read -r -p "$(printf "  Plain removal failed. Retry with %b--force%b? [y/N] " "$RED" "$NC")" force_rm || force_rm="n"
        if ! [[ "$force_rm" =~ ^[Yy] ]]; then
            if [ "$locked" = "yes" ]; then
                git -C "$MAIN_WORKTREE" worktree lock "$path" 2>/dev/null || true
            fi
            echo -e "${YELLOW}  Skipped.${NC}"
            return 1
        fi
        git -C "$MAIN_WORKTREE" worktree remove --force "$path" || return 1
    fi

    # git worktree remove deletes the folder itself; sweep up anything left
    # behind (e.g. permission oddities in node_modules).
    if [ -d "$path" ] && [ "$path" != "/" ] && [ "$path" != "$MAIN_WORKTREE" ]; then
        echo -e "${YELLOW}  Folder still present — deleting it...${NC}"
        rm -rf "$path" || return 1
    fi

    # Verify the registration is really gone (-F: the path is not a regex).
    if git -C "$MAIN_WORKTREE" worktree list --porcelain | grep -qxF "worktree $path"; then
        echo -e "${RED}  Still registered. Try: git worktree prune${NC}"
        return 1
    fi
}

REMOVED=()
FAILED=()
for idx in "${TODO[@]}"; do
    echo ""
    echo -e "${GREEN}Removing ${WT_PATHS[$idx]}...${NC}"
    if remove_worktree "$idx"; then
        REMOVED+=("$idx")
    else
        FAILED+=("$idx")
    fi
done

# --- Optionally delete the branches -----------------------------------------
BRANCHES=()
for idx in "${REMOVED[@]}"; do
    branch="${WT_BRANCHES[$idx]}"
    if [ "$branch" != "(detached)" ] \
        && ! branch_is_protected "$branch" \
        && git -C "$MAIN_WORKTREE" show-ref --verify --quiet "refs/heads/$branch"; then
        BRANCHES+=("$branch")
    fi
done

if [ "${#BRANCHES[@]}" -gt 0 ]; then
    echo ""
    echo "Local branches of the removed worktrees:"
    for branch in "${BRANCHES[@]}"; do
        echo -e "  ${YELLOW}${branch}${NC}"
    done
    read -r -p "Also delete these local branches? [y/N] " DEL_BRANCH || DEL_BRANCH="n"
    if [[ "$DEL_BRANCH" =~ ^[Yy] ]]; then
        REFUSED=()
        for branch in "${BRANCHES[@]}"; do
            if DEL_OUT="$(git -C "$MAIN_WORKTREE" branch -d "$branch" 2>&1)"; then
                echo -e "${GREEN}  Deleted $branch${NC}"
            else
                echo -e "${YELLOW}  ${DEL_OUT%%$'\n'*}${NC}"
                REFUSED+=("$branch")
            fi
        done
        if [ "${#REFUSED[@]}" -gt 0 ]; then
            read -r -p "Force delete the ${#REFUSED[@]} refused branch(es) (git branch -D)? [y/N] " FORCE_DEL || FORCE_DEL="n"
            if [[ "$FORCE_DEL" =~ ^[Yy] ]]; then
                for branch in "${REFUSED[@]}"; do
                    if DEL_OUT="$(git -C "$MAIN_WORKTREE" branch -D "$branch" 2>&1)"; then
                        echo -e "${GREEN}  Deleted $branch${NC}"
                    else
                        echo -e "${RED}  ${DEL_OUT%%$'\n'*}${NC}"
                    fi
                done
            else
                echo -e "${YELLOW}  Branches kept.${NC}"
            fi
        fi
    fi
fi

# --- Summary ----------------------------------------------------------------
echo ""
if [ "${#REMOVED[@]}" -gt 0 ]; then
    echo -e "${GREEN}=== Removed ${#REMOVED[@]} worktree(s) ===${NC}"
    for idx in "${REMOVED[@]}"; do echo "  ${WT_PATHS[$idx]}"; done
fi
NOT_REMOVED=("${FAILED[@]}" "${SKIPPED[@]}")
if [ "${#NOT_REMOVED[@]}" -gt 0 ]; then
    echo -e "${RED}=== Not removed: ${#NOT_REMOVED[@]} worktree(s) ===${NC}"
    for idx in "${NOT_REMOVED[@]}"; do echo "  ${WT_PATHS[$idx]}"; done
    exit 1
fi
