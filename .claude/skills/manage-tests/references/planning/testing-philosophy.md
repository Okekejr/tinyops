# Testing Philosophy

This document captures the core testing philosophy and principles for the project.

## Core Testing Philosophy

### Testing Pyramid Principle

**Core Principle**: Test functionality at the simplest level possible.

The testing pyramid encourages:
- **Majority Unit Tests**: Fast, isolated tests of individual functions/components
- **Some Integration Tests**: Verify systems work together correctly
- **Minimal E2E Tests**: Only for critical flows

**Typical Distribution** (guideline, not strict rule):
- ~70% Unit Tests - Most tests should be fast, isolated unit tests
- ~25% Integration Tests - Verify component interactions
- ~5% E2E Tests - Only the most critical journeys

### Minimal Mocking Philosophy (Integration Tests)

**Core Principle**: Mock the minimum necessary for reliable tests. Maximum production fidelity.

**This section applies to INTEGRATION TESTS only.** For unit tests, mocking services and external calls is expected and correct.

When writing integration tests:

- **Real Services**: Use actual service classes - all business logic runs for real
- **Mock HTTP Only**: Use appropriate mocking tools to intercept external API calls at the network boundary
- **Don't Mock Services**: Never replace entire services with mocks in integration tests
- **Mock filesystem sparingly**: Use temporary directories for file-based tests

**Why HTTP-layer mocking?**
- It's the minimum mocking - only the network boundary is mocked
- Tests 100% of your service code including HTTP client configuration, retry logic, error parsing
- Tests break when external API contracts change (this is a feature)

## Integration Testing Strategy

### Key Pattern -- Async test fixtures:

```python
import pytest
import pytest_asyncio
from unittest.mock import AsyncMock, patch

@pytest_asyncio.fixture
async def service():
    """Create service instance for testing."""
    config = Config(test_mode=True)
    return MyService(config=config)

@pytest.mark.asyncio
async def test_processes_request_in_test_mode(service):
    # Arrange
    request = Request(id="123", data="test")

    # Act
    result = await service.process(request)

    # Assert
    assert result.success is True
```

### HTTP Mocking

For integration tests, mock external HTTP calls at the boundary:

```python
import respx
from httpx import Response

@respx.mock
@pytest.mark.asyncio
async def test_fetches_data_from_external_api():
    # Mock external API
    respx.get("https://api.example.com/data").mock(
        return_value=Response(200, json={"items": [{"id": "abc", "value": 100}]})
    )

    service = DataService(config=test_config)
    items = await service.fetch_data()

    assert len(items) == 1
    assert items[0].id == "abc"
```

## Test Data Isolation

**Core Principle**: Each test should be independent and reproducible.

### Fresh Data Per Test (Default)

For most tests, use temporary directories and fresh data:

```python
@pytest.fixture
def data_dir(tmp_path):
    """Provide a clean data directory for each test."""
    data_file = tmp_path / "data.json"
    data_file.write_text("[]")
    return tmp_path

@pytest.mark.asyncio
async def test_stores_record_in_data_dir(data_dir):
    store = DataStore(data_dir=data_dir)
    record = Record(id="123", name="test")

    await store.add(record)

    records = await store.get_all()
    assert len(records) == 1
    assert records[0].id == "123"
```

## Key Principles

1. **Test at the simplest level**: Unit tests for logic, integration for interactions
2. **Tests verify contracts, not implementation details**
3. **Descriptive test names using imperative verbs**
4. **Specific assertions** - use actual values, not generic matchers unless dynamic
5. **Separation of concerns** - test your code's behavior, mock external boundaries only
6. **Fresh test data** - create test data per test (per suite for flow tests only)
