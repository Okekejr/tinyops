#!/usr/bin/env bash
# Detect hardcoded TinyOps-owned status/mode strings in service files.
# Only checks *.service.ts files and worker-main.ts (not controllers, which may
# have legitimate uses like Zod schema definitions or external API status mappings).
# Run as part of CI or pre-commit.

PATTERNS=(
  "=== *'disabled'"
  "=== *'shadow'"
  "=== *'advisory'"
  "=== *'warn'"
  "=== *'block'"
  "mode: *'shadow'"
  "mode: *'live'"
  "mode: *'disabled'"
)

# These patterns only apply to execution/rule files (not scan or reconciliation status)
EXECUTION_PATTERNS=(
  "status: *'running'"
  "status: *'timeout'"
  "status: *'failure'"
)

ERRORS=0
for pattern in "${PATTERNS[@]}"; do
  matches=$(grep -rn --include="*.service.ts" --include="worker-main.ts" \
    --exclude-dir="__tests__" --exclude-dir="tests" --exclude-dir="test" \
    -E "$pattern" apps/api/src/ \
    | grep -v "// lint:allow-literal")
  if [ -n "$matches" ]; then
    echo "ERROR: Hardcoded enum string found (use shared constants):"
    echo "$matches"
    ERRORS=$((ERRORS + 1))
  fi
done

for pattern in "${EXECUTION_PATTERNS[@]}"; do
  matches=$(grep -rn --include="worker-main.ts" \
    --include="executions.service.ts" --include="executor.service.ts" \
    -E "$pattern" apps/api/src/ \
    | grep -v "// lint:allow-literal")
  if [ -n "$matches" ]; then
    echo "ERROR: Hardcoded execution status found (use EXECUTION_STATUS from @tinyops/shared):"
    echo "$matches"
    ERRORS=$((ERRORS + 1))
  fi
done

if [ $ERRORS -gt 0 ]; then
  echo ""
  echo "Use RULE_MODES, ENFORCEMENT_LEVELS, EXECUTION_STATUS, etc. from @tinyops/shared."
  echo "If intentional, add '// lint:allow-literal' to the line."
  exit 1
fi

echo "No hardcoded enum strings found."
