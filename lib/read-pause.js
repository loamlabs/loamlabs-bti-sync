// lib/read-pause.js
// How long to wait between two pages of the variant read (Dec 27, 2026). A fixed 1 s pause over 137 pages used most of the run's time.
// Shopify reports its query-point bucket with every answer; each page costs a few points. Wait briefly, longer only when the bucket is low.
const PAGE_PAUSE_MS = 200;
const NO_STATUS_PAUSE_MS = 1000;   // the answer says nothing about the bucket: keep the old pace
const RESERVE = 500;               // points to leave for the other apps that use the same store

/** @param {object|undefined} throttle  extensions.cost.throttleStatus: { currentlyAvailable, restoreRate } */
function readPauseMs(throttle) {
    const available = Number(throttle?.currentlyAvailable), rate = Number(throttle?.restoreRate);
    if (!Number.isFinite(available) || !(rate > 0)) return NO_STATUS_PAUSE_MS;
    if (available >= RESERVE) return PAGE_PAUSE_MS;
    return Math.max(PAGE_PAUSE_MS, Math.ceil((RESERVE - available) / rate * 1000));
}

module.exports = { readPauseMs, PAGE_PAUSE_MS, NO_STATUS_PAUSE_MS, RESERVE };
