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
# "Optimize Mac Storage" evicts files: they stay listed but are dataless (older macOS: .<name>.icloud placeholders).
# A background job can't read them, so ask iCloud to download them and wait; skip rather than back up a partial copy.
evicted() {
  find "$VAULT" \( -flags +dataless -o -name '.*.icloud' \) -not -name 'workspace*.json' -print -quit | grep -q .
}
if evicted; then
  brctl download "$VAULT" >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do evicted || break; sleep 2; done
  if evicted; then
    echo "$(date '+%F %T') vault has files not downloaded from iCloud; skipping" >&2
    exit 1
  fi
fi

mkdir -p "$DEST"
[ -d "$DEST/.git" ] || git -C "$DEST" init -q
rsync -a --delete --exclude '.git' --exclude '.DS_Store' --exclude 'workspace*.json' "$VAULT/" "$DEST/"

git -C "$DEST" add -A
if git -C "$DEST" diff --cached --quiet; then
  echo "$(date '+%F %T') no changes"
else
  git -C "$DEST" -c user.name="personal-os backup" -c user.email="backup@localhost" commit -qm "snapshot $(date '+%F %T')"
  echo "$(date '+%F %T') committed $(git -C "$DEST" rev-parse --short HEAD)"
fi
