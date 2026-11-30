import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { entryShape } from '../resolve/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { isObject } from '../resolve/merge.js';
import { validateNode } from '../shape/index.js';
import { PREFIXES } from '../types.js';
import type { JsonObject, JsonValue, Node } from '../types.js';
import { isVectorImage } from '../vector/types.js';
import { forEachTree } from './paint.js';
import type { DocumentValidationContext } from './types.js';

/** The shape components a vector image holds: what `convertSvg` gives */
export const VECTOR_SHAPES: readonly string[] = ['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'drawText', 'drawGroup'];

/** Shape properties a vector image does not keep: the picture is one image, never interactive or animated */
const NOT_KEPT = ['interactive', 'draggable', 'animate'];

class VectorChecker {
    readonly errors: BuildError[] = [];

    constructor(private readonly library: ComponentLibrary) {}

    refuse(path: string, reason: string): void {
        this.errors.push(buildError('SUI-IMAGE-VECTOR', { path, reason, statePath: path }));
    }

    /** Checks the shapes of a `children` map at `path` (the map's own path), and the groups' children below them */
    children(map: JsonObject, path: string): void {
        for (const [key, value] of Object.entries(map)) {
            const at = `${path}.${key}`;
            const component = isObject(value) && typeof value.component === 'string' ? value.component : undefined;
            if (component === undefined || !VECTOR_SHAPES.includes(component) || !Object.hasOwn(this.library, component)) {
                this.refuse(at, `a vector image holds only the shapes ${VECTOR_SHAPES.join(', ')}`);
                continue;
            }
            const node = value as JsonObject;
            for (const name of NOT_KEPT) if (Object.hasOwn(node, name) || Object.hasOwn(node, `${PREFIXES.link}${name}`)) this.refuse(`${at}.${name}`, `a vector image does not keep ${name}`);
            const shape = entryShape(this.library[component]!);
            if (shape !== undefined) this.errors.push(...validateNode(shape, node as Node, at));
            if (component === 'drawGroup' && isObject(node.children as JsonValue)) this.children(node.children as JsonObject, `${at}.children`);
        }
    }
}

/**
 * The `vector` plug-in of `validateDocument` (stage 3 of the media design). Each written value of a property with the
 * `vectorImage` validator (`image.vector`, `avatar.vector`) that has the form of a vector image (the validator refuses
 * any other form as `SUI-STATE-INVALID`) has its shapes checked: a node that is not one of `VECTOR_SHAPES`, and a
 * shape that sets `interactive`, `draggable` or `animate`, is `SUI-IMAGE-VECTOR`; each shape is checked against its
 * component's shape in the catalog (`validateNode`), down through the groups. A linked value is not read
 */
export function validateVectorImages(context: DocumentValidationContext): BuildError[] {
    const checker = new VectorChecker(context.library);
    forEachTree(context, (node, path, shape) => {
        if (shape === undefined) return;
        const values = node as JsonObject;
        for (const [name, property] of Object.entries(shape.properties)) {
            if (property.validators.vectorImage !== true || !Object.hasOwn(values, name) || Object.hasOwn(values, `${PREFIXES.link}${name}`)) continue;
            const value = values[name];
            if (isVectorImage(value)) checker.children(value.children as JsonObject, `${path}.${name}.children`);
        }
    });
    return checker.errors;
}
