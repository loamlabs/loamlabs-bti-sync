// lib/run-plans.js
// Performs the planned writes within the time a serverless run has (Dec 26, 2026: a run with a large backlog was cut off partway, with no email).
// Pass 1: availability for EVERY variant (unlink, sold out / buyable). Pass 2: price and cost: price increases (and raises to MAP) first, then decreases, then cost or compare-at only. So a short run leaves prices behind, never stock.
// Stops cleanly before the time budget; the next run re-plans from the store, so what is left is simply picked up then.

/**
 * @param {object} p
 * @param {Array<{variant: object, plan: object}>} p.items  plans without skip
 * @param {{ deleteNumber: Function, policy: Function, pricing: Function }} p.write  each (variant, plan) => Promise, records its own change
 * @param {Function} p.sleep  (ms) => Promise
 * @param {Function} p.outOfTime  () => boolean
 * @returns {{ updated: number, leftStock: number, leftPrice: number }}  variants updated; variants still waiting in each pass
 */
async function runPlans({ items, write, sleep, outOfTime }) {
    const stock = items.filter(({ plan }) => plan.deleteNumber || plan.policy);
    const rank = ({ variant, plan }) => {
        const move = plan.pricing.price == null ? 0 : Number(plan.pricing.price) - Number(variant.price);
        return move > 0 ? 0 : move < 0 ? 1 : 2;
    };
    const price = items.filter(({ plan }) => plan.pricing).sort((a, b) => rank(a) - rank(b)); // stable
    const updated = new Set();
    const pass = async (list, perform) => {
        for (let i = 0; i < list.length; i++) {
            if (outOfTime()) return list.length - i;
            const { variant, plan } = list[i];
            await perform(variant, plan);
            updated.add(variant.id);
            await sleep(550); // Shopify rate limit
        }
        return 0;
    };
    const leftStock = await pass(stock, async (v, plan) => {
        if (plan.deleteNumber) await write.deleteNumber(v, plan);
        if (plan.policy) await write.policy(v, plan);
    });
    const leftPrice = await pass(price, write.pricing);
    return { updated: updated.size, leftStock, leftPrice };
}

module.exports = { runPlans };
