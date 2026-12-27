const test = require('node:test');
const assert = require('node:assert/strict');
const { runPlans } = require('../lib/run-plans');

const item = (id, plan) => ({ variant: { id }, plan: { deleteNumber: false, policy: null, pricing: null, ...plan } });
const run = async (items, limit = Infinity) => {
    const calls = [];
    const rec = (k) => async (v) => { calls.push(`${k}:${v.id}`); };
    const res = await runPlans({ items, write: { deleteNumber: rec('unlink'), policy: rec('policy'), pricing: rec('price') }, sleep: async () => {}, outOfTime: () => calls.length >= limit });
    return { calls, res };
};
const items = [item(1, { pricing: {} }), item(2, { policy: 'DENY', pricing: {} }), item(3, {}), item(4, { deleteNumber: true, policy: 'DENY' })];

test('every stock change is written before any price', async () => {
    const { calls, res } = await run(items);
    assert.deepEqual(calls, ['policy:2', 'unlink:4', 'policy:4', 'price:1', 'price:2']);
    assert.deepEqual(res, { updated: 3, leftStock: 0, leftPrice: 0 });
});
test('out of time: stops between variants and says what is left', async () => {
    const { calls, res } = await run(items, 1);
    assert.deepEqual(calls, ['policy:2']);
    assert.deepEqual(res, { updated: 1, leftStock: 1, leftPrice: 2 });
});
test('price increases are written first, then decreases, then cost-only and compare-at-only', async () => {
    const at = (id, price, pricing) => ({ variant: { id, price }, plan: { deleteNumber: false, policy: null, pricing } });
    const { calls } = await run([at(1, '10.00', { price: null, costOnly: true }), at(2, '10.00', { price: '10.00' }), at(3, '9.90', { price: '10.00' }), at(4, '12.00', { price: '11.00' })]);
    assert.deepEqual(calls, ['price:3', 'price:4', 'price:1', 'price:2']);
});
