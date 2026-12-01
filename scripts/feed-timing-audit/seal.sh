#!/usr/bin/env bash
set -euo pipefail

test -n "$NBA_API_KEY"
test -s "$AUDIT_OUTPUT/scoreboard.jsonl"
mkdir -p "$(dirname "$AUDIT_CHECKPOINT")"
tar -cz -C "$AUDIT_OUTPUT" . | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass env:NBA_API_KEY -out "$AUDIT_CHECKPOINT.tmp"
mv "$AUDIT_CHECKPOINT.tmp" "$AUDIT_CHECKPOINT"
