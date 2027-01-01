<!--
SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
SPDX-License-Identifier: ISC
-->

# AnonLobby Test Suite

This directory contains unit and integration tests for the AnonLobby bot.

## Setup

Tests are configured using Jest with TypeScript support via ts-jest.

### Installation

Install test dependencies:
```bash
npm install
```

## Running Tests

```bash
# Run all tests
npm test

# Run tests in watch mode (re-runs on file changes)
npm run test:watch

# Run tests with coverage report
npm run test:coverage
```

## Test Structure

```
tests/
├── setup.ts              # Test environment setup
├── userService.test.ts   # User service tests (alias validation, etc.)
├── rankService.test.ts   # Rank calculation tests
└── README.md            # This file
```

## Writing Tests

### Unit Tests

Unit tests should:
- Test a single function or module in isolation
- Not depend on external services (database, Telegram API, etc.)
- Use mocks/stubs for dependencies
- Be fast (< 100ms each)

Example:
```typescript
import { getRankEmoji } from '../src/bot/services/rankService';

describe('Rank Service', () => {
  it('should return Bronze emoji for reputation 0-49', () => {
    expect(getRankEmoji(0)).toBe('🥉');
    expect(getRankEmoji(49)).toBe('🥉');
  });
});
```

### Integration Tests

Integration tests should:
- Test multiple components working together
- May use a test database (configure via .env.test)
- Clean up after themselves (delete test data)
- Be slower but more comprehensive

Example structure:
```typescript
describe('User Registration Flow', () => {
  beforeAll(async () => {
    // Setup test database
  });

  afterAll(async () => {
    // Cleanup test data
  });

  it('should create user and send welcome message', async () => {
    // Test implementation
  });
});
```

## Test Environment

Tests use environment variables from `.env.test` if it exists, otherwise fall back to `.env`.

Create a `.env.test` file for test-specific configuration:
```env
DATABASE_URL=postgresql://user:pass@localhost:5432/anonlobby_test
BOT_TOKEN=test_bot_token
ADMIN_GROUP_CHAT_ID=-100123456789
MOD_GROUP_CHAT_ID=-100123456789
LOBBY_NAME=Test Lobby
```

## Coverage

Coverage reports are generated in the `coverage/` directory when running `npm run test:coverage`.

Target coverage goals:
- Statements: > 70%
- Branches: > 60%
- Functions: > 70%
- Lines: > 70%

## Adding New Tests

When adding new features:
1. Create a test file: `tests/featureName.test.ts`
2. Import the functions/classes to test
3. Write describe blocks for each major component
4. Write it/test blocks for each test case
5. Run tests to verify they pass

## Continuous Integration

Tests should be run in CI/CD pipelines before deployment:
```yaml
# Example GitHub Actions workflow
- name: Run tests
  run: npm test
- name: Upload coverage
  run: npm run test:coverage
```

## Troubleshooting

### Tests timing out
- Increase timeout in jest.config.js (currently 10000ms)
- Or use `jest.setTimeout(20000)` in specific test files

### Database connection errors
- Ensure test database is running
- Check .env.test configuration
- Verify DATABASE_URL is correct

### Module not found errors
- Run `npm install` to ensure all dependencies are installed
- Check import paths are correct (use relative paths from test files)

## Related Documentation

- [Jest Documentation](https://jestjs.io/docs/getting-started)
- [ts-jest Documentation](https://kulshekhar.github.io/ts-jest/)
- [Testing Best Practices](https://testingjavascript.com/)

## Bot-only relay smoke test

Run `bash tests/relay/bot-only-smoke.sh` from the repository with Docker
Compose, Node.js, and OpenSSL installed. The test starts an isolated bot,
worker, PostgreSQL, PgBouncer, Redis, and a simulated Telegram API. It uses
disposable credentials and volumes, and removes its containers and volumes
on exit.

The test checks the unified admin menu and its shortcut, menu permissions,
private access to `/health`, text and reply delivery, single photos, albums,
and removal of upload progress messages.
