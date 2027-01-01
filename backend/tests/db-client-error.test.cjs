const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../utils/db.js'), 'utf8');

test('checked-out pool clients handle connection errors without duplicate listeners', () => {
  class FakePool extends EventEmitter {}

  const loggedErrors = [];
  const module = { exports: {} };
  vm.runInNewContext(source, {
    URL,
    process: { env: { DATABASE_URL: 'postgres://user:password@localhost/test' } },
    console: {
      error: (...args) => loggedErrors.push(args),
      warn() {},
    },
    require(name) {
      if (name === 'pg') return { Pool: FakePool };
      throw new Error(`Unexpected dependency: ${name}`);
    },
    module,
  });

  const client = new EventEmitter();
  module.exports.pool.emit('acquire', client);
  module.exports.pool.emit('acquire', client);

  assert.doesNotThrow(() => client.emit('error', new Error('Connection terminated unexpectedly')));
  assert.equal(loggedErrors.length, 1);
  assert.equal(loggedErrors[0][0], 'PostgreSQL client error:');
});
