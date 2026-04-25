# Run Tests Guide

Comprehensive guide for running all types of tests in the project. Adapt commands to match the project's actual test runner and directory structure.

## Quick Reference

Discover the project's test setup first:
- Check `package.json`, `pyproject.toml`, `Makefile`, or CI config for test commands
- Look for a `tests/` or `__tests__/` directory
- Identify the test runner (pytest, jest, vitest, mocha, etc.)

### Common Test Runner Commands

| What | pytest | jest/vitest |
|------|--------|-------------|
| All tests | `pytest` | `npm test` / `npx vitest` |
| Specific directory | `pytest tests/unit/` | `npx jest tests/unit/` |
| Specific file | `pytest tests/test_example.py` | `npx jest tests/example.test.ts` |
| Specific test | `pytest tests/test_example.py::test_name` | `npx jest -t "test name"` |
| Pattern match | `pytest -k "pattern"` | `npx jest --testPathPattern="pattern"` |
| Verbose output | `pytest -v` | `npx jest --verbose` |
| Watch mode | `pytest-watch` or `ptw` | `npx jest --watch` |
| Coverage | `pytest --cov=src --cov-report=term-missing` | `npx jest --coverage` |
| Only failed | `pytest --lf` | `npx jest --onlyFailures` |
| Stop on first fail | `pytest -x` | `npx jest --bail` |

## Unit Tests

```bash
# Run all unit tests (adapt path to your project)
# pytest tests/unit/
# npx jest tests/unit/

# Run specific test file
# pytest tests/test_example.py
# npx jest tests/example.test.ts

# Run tests matching a name pattern
# pytest -k "pattern"
# npx jest -t "pattern"

# Watch mode (re-runs on file changes)
# ptw tests/
# npx jest --watch
```

## Integration Tests

```bash
# Run integration tests (if separated by marker or directory)
# pytest -m integration
# pytest tests/integration/
# npx jest tests/integration/
```

## Coverage

```bash
# Full coverage report (Python)
# pytest --cov=src --cov-report=term-missing

# Full coverage report (JS/TS)
# npx jest --coverage

# HTML coverage report (Python)
# pytest --cov=src --cov-report=html
# Open htmlcov/index.html in browser
```

## Linting

```bash
# Check for linting issues (adapt to project's linter)
# Python: ruff check . / flake8 / pylint
# JS/TS: npx eslint . / npx biome check

# Auto-fix issues
# Python: ruff check . --fix
# JS/TS: npx eslint . --fix
```

## Type Checking

```bash
# Python: mypy src/
# TypeScript: npx tsc --noEmit
```

## Debugging Test Failures

### Common Issues

1. **Async test errors**
   - Ensure async test support is installed and configured
   - Python: `pip install pytest-asyncio` and use `@pytest.mark.asyncio`
   - JS/TS: Most runners handle async natively

2. **Import/module errors**
   - Ensure dependencies are installed (`pip install -e ".[dev]"` or `npm install`)
   - Check that module paths are correct

3. **Mock not resetting between tests**
   - Use fixtures or beforeEach/afterEach with proper scope
   - Prefer function-scoped fixtures (default)

4. **Stale test data**
   - Use temporary directories/files for file-based tests
   - Never use production data directories in tests

### Verbose/Debug Output

```bash
# Verbose output (show test names)
# pytest -v / npx jest --verbose

# Very verbose (show full diffs)
# pytest -vv

# Show print/console statements
# pytest -s / npx jest --silent=false

# Debug a specific test
# pytest --pdb tests/test_example.py::test_name
# node --inspect-brk ./node_modules/.bin/jest --runInBand tests/example.test.ts

# Show slowest tests
# pytest --durations=10
```
