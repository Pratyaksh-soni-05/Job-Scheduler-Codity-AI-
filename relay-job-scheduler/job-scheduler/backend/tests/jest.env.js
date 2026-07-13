// Runs before any test file is imported/required, so modules that read
// process.env at import time (src/config -> src/db/pool) pick up the test
// database instead of the dev one.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/jobscheduler_test';
process.env.JWT_SECRET = 'test-secret';
