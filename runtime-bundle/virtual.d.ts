declare module 'virtual:runtime-core' {
    import type { PackageManifest, RuntimePackage } from '@punyts/stateui-app/runtime';

    /** The `core` runtime package: its components' library entries, `register`, functions and overlays */
    export const core: RuntimePackage;
    /** The other packages: script, components and the packages each needs */
    export const manifest: PackageManifest;
}
