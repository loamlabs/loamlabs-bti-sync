// The whole handler against fake services with the store's real size (Dec 27, 2026): 34,006 variants, 919 linked, 1 stock change, 218 price increases
// and 277 other price/cost changes waiting. Time is simulated. Latencies were set so the code before this change writes about 40 a run, as seen live.
// Set CATCH_UP_PRINT=1 to print every run; CATCH_UP_SLOW=1 for slower services.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const path = require('path');

const SLOW = !!process.env.CATCH_UP_SLOW;
const ROOT = process.env.CATCH_UP_ROOT || path.join(__dirname, '..');
const MS = SLOW ? { page: 450, put: 700, setup: 45000 } : { page: 256, put: 450, setup: 30000 };
const TOTAL = 34006, LINKED = 919, UP = 218, OTHER = 277;

let t = 0; const realSetImmediate = setImmediate;
Date.now = () => t;
global.setTimeout = (f, ms) => { t += ms || 0; realSetImmediate(f); };

// every third variant of the last stretch is linked, like the real list; kinds are spread through it
const kindOf = (n) => { const k = (n * 379) % LINKED; return k === 0 ? 'stock' : k <= UP ? 'up' : k <= UP + OTHER ? 'other' : 'ok'; };
let linkedSeen = 0;
const store = Array.from({ length: TOTAL }, (_, i) => {
    const linked = i % 37 === 0 && linkedSeen < LINKED;
    const n = linked ? linkedSeen++ : -1, kind = linked ? kindOf(n) : 'ok';
    return { id: `gid://shopify/ProductVariant/${i}`, title: `v${i}`, kind,
        price: kind === 'up' ? '9.00' : '10.00', compareAtPrice: '10.00', inventoryQuantity: 0, inventoryPolicy: kind === 'stock' ? 'DENY' : 'CONTINUE',
        inventoryItem: { id: `gid://shopify/InventoryItem/${i}`, unitCost: { amount: kind === 'other' ? '4.00' : '5.00' } },
        btiPartNumber: linked ? { value: `P${i}` } : null, product: { title: 'T' } };
});
const byId = new Map(store.map((v) => [v.id.split('/').pop(), v]));
let writes = [], mails = [];
const stubs = {
    '@shopify/shopify-api': { shopifyApi: () => ({ clients: {
        Graphql: class { async request(q, o) { t += MS.page; const from = Number(o?.variables?.cursor || 0), to = from + 250;
            return { data: { productVariants: { edges: store.slice(from, to).map((node) => ({ node: { ...node, inventoryItem: { ...node.inventoryItem, unitCost: { ...node.inventoryItem.unitCost } } } })), pageInfo: { hasNextPage: to < TOTAL, endCursor: String(to) } } },
                extensions: { cost: { throttleStatus: { currentlyAvailable: 1994, restoreRate: 100 } } } }; } },
        Rest: class { async put({ path: p, data }) { t += MS.put; const id = p.match(/(\d+)\.json/)[1], v = byId.get(id);
            if (data.variant?.inventory_policy) { v.inventoryPolicy = data.variant.inventory_policy.toUpperCase(); writes.push('stock'); }
            else if (data.variant) { writes.push(Number(data.variant.price) > Number(v.price) ? 'up' : 'other'); v.price = data.variant.price; v.compareAtPrice = data.variant.compare_at_price; }
            else v.inventoryItem.unitCost.amount = data.inventory_item.cost; } },
    } }) },
    '@shopify/shopify-api/adapters/node': {},
    resend: { Resend: class { emails = { send: async (m) => { mails.push(m); } }; } },
    '@supabase/supabase-js': { createClient: () => ({}) },
};
const load = Module._load;
Module._load = function (request, ...rest) {
    if (request in stubs) return stubs[request];
    if (request === '../lib/watcher-managed') return { fetchWatcherManagedSet: async () => { t += MS.setup; return new Set(); } };
    const m = load.call(this, request, ...rest);
    if (request === '../lib/feed-check') return { ...m, readPreviousCount: async () => null, recordCount: async () => {} };
    return m;
};

test('the backlog is finished in a few runs, price increases first, and every run stops in time and sends its report', async () => {
    global.fetch = async () => ({ ok: true, text: async () => 'id,available,your_price,msrp,map\n' + store.filter((v) => v.btiPartNumber).map((v) => `${v.btiPartNumber.value},1,5,10,10`).join('\n') });
    Object.assign(process.env, { SHOPIFY_STORE_DOMAIN: 'x.myshopify.com', CRON_SECRET: 's', SUPABASE_URL: 'u' });
    const handler = require(path.join(ROOT, 'api/index.js'));
    const log = console.log; console.log = () => {};
    const runs = [];
    try {
        for (let n = 1; n <= 30; n++) {
            writes = []; mails = []; const start = t;
            let status; await handler({ headers: { authorization: 'Bearer s' } }, { status(c) { status = c; return this; }, send() {}, json() {} });
            const run = { n, stock: writes.filter((w) => w === 'stock').length, up: writes.filter((w) => w === 'up').length, other: writes.filter((w) => w === 'other').length,
                seconds: Math.round((t - start) / 1000), emails: mails.length, unfinished: /Run not finished/.test(mails[0]?.html || ''), status };
            runs.push(run);
            if (!run.unfinished) break;
        }
    } finally { console.log = log; }
    if (process.env.CATCH_UP_PRINT) for (const r of runs) console.log(JSON.stringify(r));
    const sum = (k) => runs.reduce((a, r) => a + r[k], 0);
    assert.deepEqual([sum('stock'), sum('up'), sum('other')], [1, UP, OTHER]);
    for (const r of runs) { assert.equal(r.status, 200); assert.equal(r.emails, 1); assert.ok(r.seconds <= 265, `run ${r.n} took ${r.seconds} s`); }
    assert.ok(runs.length <= (SLOW ? 12 : 6), `took ${runs.length} runs`);
    const firstOther = runs.findIndex((r) => r.other > 0);
    assert.ok(runs.slice(firstOther + 1).every((r) => r.up === 0), 'no cost-only change before every increase');
});
