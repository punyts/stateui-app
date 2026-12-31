/**
 * The time a node gives the timer primitive (docs/design/stateui-hard-ip-catalog.md): its adapter is the browser's
 * in-memory clock (`@punyts/stateui-app/dom`) or the edge's (`@punyts/statenet/edge`). Tests pass a clock they move
 */
export interface Clock {
    /** Epoch milliseconds */
    now(): number;
    /** Runs `run` once at `at` (epoch milliseconds), at once when it has passed; returns the function that cancels it */
    wake(at: number, run: () => void): () => void;
}
