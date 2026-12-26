// Run with: npm test   (node --test, no extra dependencies)
const test = require('node:test');
const assert = require('node:assert/strict');
const { planVariant, isRealPartNumber } = require('../lib/plan-variant');

const variant = (over) => ({
    btiPartNumber: 'OU3000', inventoryQuantity: 0, inventoryPolicy: 'DENY', price: '116.99', compareAtPrice: '116.99',
    unitCostAmount: '70.00', outOfStockAction: null, priceAdjustmentPct: null, ...over
});
const feed = { available: 7, cost: 70, msrp: 116.99 };
const plan = (over) => planVariant({ variant: variant(), btiData: feed, isManagedByWatcher: false, btiMonitorActive: false, ...over });

test('isRealPartNumber', () => {
    assert.equal(isRealPartNumber('OU3000'), true);
    for (const v of [null, undefined, '', '  ', 'IGNORE', 'ignore', ' Ignore ']) assert.equal(isRealPartNumber(v), false, String(v));
});

// ---- (a) IGNORE / blank
test('(a) IGNORE is skipped, never discontinued: no delete, no policy, no price (the Oct 31 email case)', () => {
    for (const managed of [true, false]) for (const flag of [true, false]) {
        const p = plan({ variant: variant({ btiPartNumber: 'IGNORE', inventoryPolicy: 'CONTINUE' }), btiData: undefined, isManagedByWatcher: managed, btiMonitorActive: flag });
        assert.ok(p.skip, `managed=${managed} flag=${flag}`);
        assert.equal(p.deleteNumber, false);
        assert.equal(p.policy, null);
        assert.equal(p.pricing, null);
    }
});
test('(a) blank number is skipped', () => {
    assert.ok(plan({ variant: variant({ btiPartNumber: '' }), btiData: undefined }).skip);
});

// ---- watcher authority
test('watcher-managed variant with flag false is skipped completely', () => {
    const p = plan({ isManagedByWatcher: true, btiMonitorActive: false });
    assert.ok(p.skip);
    assert.equal(p.policy, null);
    assert.equal(p.pricing, null);
});

// ---- (b) never delete the number of a watcher-managed variant
test('(b) watcher-managed + flag true + part missing from feed: number kept, notice, policy DENY when it was CONTINUE', () => {
    const p = plan({ variant: variant({ inventoryPolicy: 'CONTINUE' }), btiData: undefined, isManagedByWatcher: true, btiMonitorActive: true });
    assert.equal(p.skip, null);
    assert.equal(p.deleteNumber, false);
    assert.match(p.notice, /not in BTI's feed/);
    assert.equal(p.policy, 'DENY');
    assert.equal(p.availabilityText, 'Made Unavailable (Missing from BTI feed)');
    assert.equal(p.pricing, null);
});
test('(b) a part missing from the feed on a NON-managed variant is still unlinked (old behaviour)', () => {
    const p = plan({ variant: variant({ inventoryPolicy: 'CONTINUE' }), btiData: undefined });
    assert.equal(p.deleteNumber, true);
    assert.equal(p.policy, 'DENY');
    assert.equal(p.availabilityText, null);   // reported as the unlink line only
    assert.equal(p.notice, null);
    assert.equal(p.pricing, null);
});

// ---- (c) price and compare-at
test('(c) watcher-managed + flag true: never a price or compare-at, cost only when it changed', () => {
    const changed = plan({ isManagedByWatcher: true, btiMonitorActive: true, variant: variant({ unitCostAmount: '60.00' }) });
    assert.deepEqual(changed.pricing, { price: null, compareAt: null, cost: '70.00', costOnly: true });
    const same = plan({ isManagedByWatcher: true, btiMonitorActive: true });
    assert.equal(same.pricing, null);
});

// ---- (d) policy handling for flag true
test('(d) flag true: BTI in stock and policy DENY -> CONTINUE', () => {
    const p = plan({ isManagedByWatcher: true, btiMonitorActive: true });
    assert.equal(p.policy, 'CONTINUE');
    assert.equal(p.availabilityText, 'Made Available');
});
test('(d) flag true: BTI and Shopify both 0 and policy CONTINUE -> DENY', () => {
    const p = plan({ isManagedByWatcher: true, btiMonitorActive: true, btiData: { available: 0, cost: 70, msrp: 116.99 }, variant: variant({ inventoryPolicy: 'CONTINUE' }) });
    assert.equal(p.policy, 'DENY');
    assert.equal(p.availabilityText, 'Made Unavailable');
});
test('local Shopify stock keeps the item available even when BTI has none', () => {
    const p = plan({ btiData: { available: 0, cost: 70, msrp: 116.99 }, variant: variant({ inventoryQuantity: 3, inventoryPolicy: 'CONTINUE' }) });
    assert.equal(p.policy, null);
});
test('out_of_stock_action other than Make Unavailable: policy untouched', () => {
    const p = plan({ variant: variant({ outOfStockAction: 'Continue Selling' }) });
    assert.equal(p.policy, null);
});

// ---- unchanged behaviour for BTI-only (non-managed) variants
test('non-managed: price is BTI MSRP, no default discount (OneUp 116.99)', () => {
    const p = plan({ variant: variant({ price: '100.00', compareAtPrice: '100.00' }) });
    assert.equal(p.pricing.price, '116.99');
    assert.equal(p.pricing.compareAt, '116.99');
    assert.equal(p.pricing.costOnly, false);
});
test('non-managed: price_adjustment_percentage is honoured, sale gap is kept', () => {
    const pct = plan({ variant: variant({ price: '1.00', compareAtPrice: '1.00', priceAdjustmentPct: '10' }) });
    assert.equal(pct.pricing.price, '128.69');
    assert.equal(pct.pricing.compareAt, '128.69');
    const gap = plan({ variant: variant({ price: '100.00', compareAtPrice: '110.00' }) });
    assert.equal(gap.pricing.price, '116.99');
    assert.equal(gap.pricing.compareAt, '116.99'); // the old "was" price (110) is no longer above the price
    const kept = plan({ variant: variant({ price: '100.00', compareAtPrice: '130.00' }) });
    assert.equal(kept.pricing.compareAt, '146.99');
});
test('non-managed: nothing to do when everything already matches', () => {
    const p = plan({ variant: variant({ price: '116.99', compareAtPrice: '116.99', inventoryPolicy: 'CONTINUE' }) });
    assert.equal(p.policy, null);
    assert.equal(p.pricing, null);
});
test('no price update when BTI has no msrp or cost', () => {
    assert.equal(plan({ btiData: { available: 7, cost: 0, msrp: 0 } }).pricing, null);
});

// ---- never below MAP (Jerry, Oct 29)
const mapPrice = (btiData, v) => plan({ btiData: { available: 7, cost: 10, ...btiData }, variant: variant({ price: '1.00', compareAtPrice: null, ...v }) }).pricing.price;
test('MAP: price is the higher of MSRP and MAP; MAP of 0 or missing means MSRP', () => {
    assert.equal(mapPrice({ msrp: 30, map: 30 }), '30.00');
    assert.equal(mapPrice({ msrp: 30, map: 32 }), '32.00');
    assert.equal(mapPrice({ msrp: 30, map: 25 }), '30.00');
    assert.equal(mapPrice({ msrp: 30, map: 0 }), '30.00');
    assert.equal(mapPrice({ msrp: 30 }), '30.00');
});
test('MAP: a negative price_adjustment_percentage cannot go under MAP; without MAP it still applies; a markup stays', () => {
    assert.equal(mapPrice({ msrp: 24.99, map: 24.99 }, { priceAdjustmentPct: '-40' }), '24.99');
    assert.equal(mapPrice({ msrp: 24.99, map: 0 }, { priceAdjustmentPct: '-40' }), '14.99');
    assert.equal(mapPrice({ msrp: 100, map: 100 }, { priceAdjustmentPct: '2' }), '102.00');
});
test('MAP: the old 1% "sale" (price 0.99 x MSRP, compare-at MSRP) loses its badge', () => {
    const p = plan({ btiData: { available: 7, cost: 10, msrp: 254.9, map: 254.9 }, variant: variant({ price: '252.35', compareAtPrice: '254.90' }) });
    assert.deepEqual([p.pricing.price, p.pricing.compareAt], ['254.90', '254.90']);
});
