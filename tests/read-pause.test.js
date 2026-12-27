const test = require('node:test');
const assert = require('node:assert/strict');
const { readPauseMs } = require('../lib/read-pause');

const at = (currentlyAvailable) => readPauseMs({ currentlyAvailable, restoreRate: 100 });
test('short pause while the bucket is healthy', () => { assert.equal(at(1994), 200); assert.equal(at(500), 200); });
test('waits for the bucket to refill when it is low', () => { assert.equal(at(100), 4000); assert.equal(at(0), 5000); assert.equal(at(495), 200); });
test('keeps the old 1 s pause when Shopify says nothing', () => { assert.equal(readPauseMs(undefined), 1000); assert.equal(readPauseMs({}), 1000); });
