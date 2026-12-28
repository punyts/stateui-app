import type { AssetPart, ComposedPart, DatasetPart, LensPart, LogicModule, ModelPart, PartRef, ReferencePart, ThemePart } from '../blueprint/types.js';
import type { BuildError } from '../errors/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import type { AppDocument } from '../types.js';

/** The owner's parts an app can use, by name; plain maps, so assembling does no IO */
export interface PartSource {
    themes?: Readonly<Record<string, ThemePart>>;
    modules?: Readonly<Record<string, LogicModule>>;
    models?: Readonly<Record<string, ModelPart>>;
    /** Reference sets: the codes and units a dataset's records are checked against */
    references?: Readonly<Record<string, ReferencePart>>;
    lenses?: Readonly<Record<string, LensPart>>;
    datasets?: Readonly<Record<string, DatasetPart>>;
    components?: Readonly<Record<string, ComposedPart>>;
    /**
     * The owner's assets the app names: icons ride in the document's `icons`, shapes and props expand as composed
     * components, images and clips ride in the document's `assets`, and a model a node places expands to a `model` node
     * and rides there with the textures it names, which must be here too
     */
    assets?: Readonly<Record<string, AssetPart>>;
    /**
     * The owner's address name each model or texture asset belongs to (its own owner's, or the library owner's it links),
     * the `<owner>` of `/assets/<owner>/<name>/…` the page reads the bytes from; it rides in the document's `assets`
     */
    assetOwners?: Readonly<Record<string, string>>;
}

export interface AssembleOptions {
    /**
     * The component library. With it, a component name that is neither an owner component nor a library component
     * is `SUI-USES-MISSING`; without it, such a name is left to `validateDocument` (`SUI-NODE-UNKNOWN`)
     */
    library?: ComponentLibrary;
}

/** An error of assembling; `part` is set when the error belongs to a part other than the app (a logic module) */
export interface AssembleError extends BuildError {
    part?: PartRef;
}

export interface AssembleResult {
    /** The document the runtime mounts: `app` is the app node, `screens` the screens it lays out */
    document: AppDocument;
    /**
     * `SUI-USES-MISSING` for each part named in `uses` (or a component in a node) that the owner does not have, and the
     * binding errors of the logic modules: `SUI-USES-NEEDS`, `SUI-USES-MODEL` and `SUI-MODULE-PARAM`
     */
    errors: AssembleError[];
    /**
     * Every owner part the app reads, once each, in the order found: themes, data with the model of each binding, logic
     * modules with the models they need, components
     */
    uses: PartRef[];
}

/** An error of an app validation, with the part that holds its path */
export interface AppValidationError extends BuildError {
    part: PartRef;
}

export interface AppValidation {
    valid: boolean;
    errors: AppValidationError[];
    /** The assembled document that was checked */
    document: AppDocument;
    uses: PartRef[];
}
