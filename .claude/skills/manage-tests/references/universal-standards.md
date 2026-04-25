# Universal Test Standards

Cross-cutting rules for ALL tests in the project.

**Applies to**: All test files

---

## Quick Reference

| Item | Rule |
|------|------|
| **Test naming** | Use imperative verbs, never "should" or "handle" |
| **Import order** | stdlib > third-party > local |
| **Between groups** | Blank line REQUIRED |
| **Within groups** | Blank lines FORBIDDEN |
| **Verify** | Run linter and type checker before marking complete |

---

## Test Naming Standards

Test names are documentation. They must be precise, complete, and imperative.

### Five Rules

#### 1. NEVER use "should" or "handle"

```
# WRONG
test_should_create_record
test_handles_error
test_should_calculate_correctly

# CORRECT
test_creates_record_with_valid_input
test_raises_validation_error_when_input_empty
test_calculates_total_as_sum_of_line_items
```

#### 2. Use imperative verbs

Start with action verbs: `creates`, `calls`, `returns`, `raises`, `sends`, `calculates`, `detects`, `pauses`, `triggers`, `filters`.

#### 3. Include ALL significant behaviors

```
# WRONG - Test also sends notification but name omits it
test_detects_anomaly

# CORRECT - All behaviors included
test_detects_anomaly_and_sends_notification
```

**Significant behaviors:** API calls, notifications, state mutations, validation checks, file writes, external service calls.

#### 4. Specify conditions

```
# WRONG - Missing condition
test_raises_error
test_returns_none

# CORRECT - Includes condition
test_raises_rate_limit_error_after_3_consecutive_failures
test_returns_none_when_record_not_found
```

#### 5. Match assertions exactly

If test only checks `mock_service.send.assert_called_once()`, name must say `calls send`, not `processes request`.

### Pattern Template

```
test_[VERB]_[WHAT]_[WITH/WHEN]_[CONDITION]_[AND]_[ADDITIONAL BEHAVIORS]
```

Examples:
- `test_creates_user_when_email_is_valid`
- `test_raises_quota_error_when_limit_exceeded`
- `test_retries_request_after_timeout_with_exponential_backoff`
- `test_calculates_discount_capped_at_50_percent`

### Verb Quick Reference

| Type | Verbs | Example |
|------|-------|---------|
| **Unit** | creates, calls, returns, raises, calculates, filters | `test_calculates_total_including_tax` |
| **Integration** | detects, executes, tracks, monitors, pauses | `test_detects_duplicate_and_skips_processing` |
| **Async** | fetches, sends, subscribes, reconnects | `test_reconnects_after_disconnect_with_backoff` |

---

## Import Order

All tests must follow standard import ordering.

### Import Groups (in order)

1. **stdlib** - Standard library modules
2. **third-party** - Installed packages
3. **local** - Project imports

### Spacing Rules

- **Blank lines BETWEEN groups** (required)
- **NO blank lines WITHIN groups** (forbidden)
- **Alphabetized within each group** (case-insensitive)

### Correct Example

```python
import asyncio  # stdlib group
import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest  # third-party group
from httpx import Response

from src.services.user import UserService  # local group
from src.models.user import User
```

---

## Verification Commands

**Before marking any test file as complete:**

Run the project's linter, type checker, and test runner. For example:

```bash
# 1. Auto-fix linting issues (adapt to your linter)
# ruff check . --fix / npx eslint . --fix

# 2. Verify type checking (if applicable)
# mypy src/ / npx tsc --noEmit

# 3. Run the tests
# pytest / npm test

# 4. Run specific test file
# pytest tests/test_example.py / npx jest tests/example.test.ts

# 5. Run with verbose output
# pytest -v / npx jest --verbose
```

---

## AAA Pattern (Arrange, Act, Assert)

Every test must follow the AAA pattern with clear sections:

```python
async def test_creates_user_with_valid_email():
    # Arrange
    service = UserService(db=mock_db)
    email = "user@example.com"

    # Act
    user = await service.create(email=email)

    # Assert
    assert user.email == email
    assert user.id is not None
```

---

## Checklist

Before marking a test file as complete:

- [ ] Ran linting with auto-fix
- [ ] Import order follows groups (stdlib > third-party > local)
- [ ] Blank lines BETWEEN groups, NO blank lines WITHIN groups
- [ ] ZERO lint errors
- [ ] Type checking passes (if applicable)
- [ ] Test names use imperative verbs (no "should" or "handle")
- [ ] Test names describe all significant behaviors
- [ ] Clear AAA sections in every test
