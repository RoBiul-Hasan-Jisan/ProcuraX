/** Runs against a REAL MongoDB replica set (MONGODB_TEST_URI). Only Firebase token verification is faked. */
const base = require('./jest.config');
module.exports = {
  ...base,
  testMatch: ['<rootDir>/tests/integration/**/*.int.ts'],
  setupFiles: ['<rootDir>/tests/integration/env.ts'],
  setupFilesAfterEnv: [],
  testTimeout: 60000,
};
