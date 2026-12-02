/**
 * The exports of `@punyts/stateui-app` the browser runtime reads: the package barrel without the logic engine, models,
 * versions, blueprints, assembly and conversion. The runtime packages (runtime-bundle/build.ts) resolve
 * `@punyts/stateui-app` to this module, so `core` never holds that code; the `logic` package does
 * (docs/design/stateui-runtime-packages.md)
 */
export * from './core/runtimeIndex.js';
export * from './dom/index.js';
export * from './runtime/index.js';
