#!/bin/bash
# Snapshots the vault into a local git repo outside iCloud: one commit per run that has changes.
# iCloud syncs deletions to every device; this keeps history that sync can't take away.
set -euo pipefail
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:$PATH"

VAULT="${PERSONAL_OS_VAULT:-$HOME/Library/Mobile Documents/iCloud~md~obsidian/Documents/Phuong OS}"
DEST="${PERSONAL_OS_BACKUP:-$HOME/Backups/phuong-os}"

[ -d "$VAULT" ] || { echo "vault not found: $VAULT" >&2; exit 1; }
# A vault with no notes means iCloud is mid-sync or the path is wrong; don't record that as "everything deleted".
find "$VAULT" -name '*.md' -not -path '*/.trash/*' -print -quit | grep -q . || { echo "no notes in $VAULT; skipping" >&2; exit 1; }
# Evicted files appear as .<name>.icloud placeholders; copying them would look like deletions.
if find "$VAULT" -name '.*.icloud' -print -quit | grep -q .; then
  echo "vault has files not downloaded from iCloud; skipping" >&2
  exit 1
fi

mkdir -p "$DEST"
[ -d "$DEST/.git" ] || git -C "$DEST" init -q
rsync -a --delete --exclude '.git' --exclude '.DS_Store' --exclude '.obsidian/workspace*.json' "$VAULT/" "$DEST/"

git -C "$DEST" add -A
if git -C "$DEST" diff --cached --quiet; then
  echo "$(date '+%F %T') no changes"
else
  git -C "$DEST" -c user.name="personal-os backup" -c user.email="backup@localhost" commit -qm "snapshot $(date '+%F %T')"
  echo "$(date '+%F %T') committed $(git -C "$DEST" rev-parse --short HEAD)"
fi
