import { nearestNames } from '../assemble/nearest.js';
import { nodePresentationProblems, nodeSuggestedProblems } from './presentation.js';
import { buildError } from '../errors/index.js';
import type { BuildError } from '../errors/index.js';
import { entryShape } from '../resolve/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { isObject } from '../resolve/merge.js';
import { nodeChildren } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import { RESERVED_KEYS } from '../types.js';
import type { JsonObject, JsonValue, Node } from '../types.js';
import type { DocumentValidationContext } from '../validate/types.js';
import { themeOverlays, themeSource, appThemeNames, themeTokens } from './appThemes.js';
import { contrastRatio, MIN_CONTRAST, resolveLiteral } from './contrast.js';
import { DEFAULT_LEAVES, tokenLayer } from './defaults.js';
import { referencesOf } from './references.js';
import type { ComponentToken, TokenLayer, TokenTree, TokenType } from './types.js';
import { validateTokenValue } from './value.js';

const APP_PATH = '$.app';
const SEGMENT = /^[a-z0-9]+$/;

interface Override {
    path: string;
    statePath: string;
    value: JsonValue;
    /** The keys from `theme` down; a key with a dot or another character a token name cannot have is rejected */
    segments: readonly string[];
}

/** The type of every token a node may name: the default tree and the library's component tokens */
function typeTable(components: readonly ComponentToken[]): Map<string, TokenType | undefined> {
    const types = new Map<string, TokenType | undefined>();
    for (const leaf of DEFAULT_LEAVES) types.set(leaf.path, leaf.type);
    for (const token of components) types.set(token.path, token.type);
    return types;
}

/** The leaves of a node's `theme` object, each with the dotted token path and its state path */
function leavesOf(theme: JsonObject, base: string, prefix: readonly string[] = []): Override[] {
    const leaves: Override[] = [];
    for (const [key, value] of Object.entries(theme)) {
        const segments = [...prefix, key];
        if (isObject(value)) leaves.push(...leavesOf(value, `${base}.${key}`, segments));
        else leaves.push({ path: segments.join('.'), statePath: `${base}.${key}`, value, segments });
    }
    return leaves;
}

/**
 * `SUI-THEME-TOKEN` for a leaf that names no token. A token path written as one dotted key (`"recordgrid.itemmin"`)
 * is told to nest, since a key of the state tree never holds a dot; any other gets the nearest token paths
 */
function tokenError(leaf: Override, types: ReadonlyMap<string, TokenType | undefined>): BuildError {
    const error = buildError('SUI-THEME-TOKEN', { path: leaf.path, statePath: leaf.statePath });
    const dotted = leaf.segments.some((segment) => segment.includes('.'));
    if (dotted && types.has(leaf.path) && leaf.path.split('.').every((segment) => SEGMENT.test(segment))) {
        const steps = leaf.path.split('.');
        error.message += `; a node theme nests the steps of a token path as keys: ${steps.map((step) => `{ "${step}": `).join('')}…${' }'.repeat(steps.length)}`;
        return error;
    }
    const near = nearestNames(leaf.path, types.keys());
    if (near.length > 0) error.message += `; nearest: ${near.join(', ')}`;
    return error;
}

function refError(leaf: Override, target: string, reason: string): BuildError {
    return buildError('SUI-THEME-REF', { path: leaf.path, statePath: leaf.statePath, target, name: reason });
}

/** The reason a layer may not reference the layer of its target, or undefined when it may */
function directionReason(from: TokenLayer, to: TokenLayer): string | undefined {
    if (from === 'semantic' && to === 'component') return 'a semantic token cannot reference a component token';
    if (from === 'component' && to !== 'semantic') return 'a component token may only reference semantic tokens';
    return undefined;
}

/** A cycle among the references that the overrides of one node make with each other */
function cycleErrors(valid: readonly Override[]): BuildError[] {
    const byPath = new Map(valid.map((leaf) => [leaf.path, leaf]));
    const errors: BuildError[] = [];
    const state = new Map<string, 'open' | 'done'>();
    const stack: string[] = [];
    const visit = (path: string): void => {
        state.set(path, 'open');
        stack.push(path);
        const leaf = byPath.get(path) as Override;
        for (const next of typeof leaf.value === 'string' ? referencesOf(leaf.value) : []) {
            if (!byPath.has(next)) continue;
            const seen = state.get(next);
            if (seen === 'open') {
                const chain = [...stack.slice(stack.indexOf(next)), next];
                errors.push(refError(byPath.get(chain[0] as string) as Override, chain.join(' -> '), 'cycle'));
            } else if (seen === undefined) visit(next);
        }
        stack.pop();
        state.set(path, 'done');
    };
    for (const path of byPath.keys()) if (!state.has(path)) visit(path);
    return errors;
}

function checkTheme(
    node: Node,
    path: string,
    types: ReadonlyMap<string, TokenType | undefined>,
    errors: BuildError[]
): void {
    if (!Object.hasOwn(node, RESERVED_KEYS.theme)) return;
    const at = `${path}.${RESERVED_KEYS.theme}`;
    const theme = node[RESERVED_KEYS.theme] as JsonValue;
    if (!isObject(theme)) {
        errors.push(buildError('SUI-DOC-TYPE', { key: RESERVED_KEYS.theme, path: at, statePath: at }));
        return;
    }
    const typeOf = (token: string): TokenType | undefined => types.get(token);
    const accepted: Override[] = [];
    for (const leaf of leavesOf(theme, at)) {
        if (!leaf.segments.every((segment) => SEGMENT.test(segment)) || !types.has(leaf.path)) {
            errors.push(tokenError(leaf, types));
            continue;
        }
        const layer = tokenLayer(leaf.path);
        if (layer === 'primitive') {
            errors.push(
                buildError('SUI-THEME-LAYER', {
                    name: leaf.path,
                    path: leaf.path,
                    component: node.component,
                    other: path,
                    statePath: leaf.statePath
                })
            );
            continue;
        }
        if (typeof leaf.value !== 'string') {
            errors.push(
                buildError('SUI-THEME-VALUE', { path: leaf.path, statePath: leaf.statePath, name: types.get(leaf.path) as TokenType })
            );
            continue;
        }
        const before = errors.length;
        for (const target of referencesOf(leaf.value)) {
            if (!types.has(target)) {
                errors.push(refError(leaf, target, 'no such token'));
                continue;
            }
            const reason = directionReason(layer, tokenLayer(target));
            if (reason !== undefined) errors.push(refError(leaf, target, reason));
        }
        if (errors.length > before) continue;
        const type = types.get(leaf.path) as TokenType;
        if (!validateTokenValue(type, leaf.value, typeOf)) {
            errors.push(buildError('SUI-THEME-VALUE', { path: leaf.path, statePath: leaf.statePath, name: type }));
            continue;
        }
        accepted.push(leaf);
    }
    errors.push(...cycleErrors(accepted));
}

const TEXT_TOKEN = 'color.text.base';
const TEXT_TOKENS = [TEXT_TOKEN, 'color.text.muted'];
const SURFACE_BASE = 'color.surface.base';
const SURFACE_TOKENS = [SURFACE_BASE, 'color.surface.raised', 'color.surface.sunken', 'color.surface.overlay'];

/** A node with its path, as the walk passes its ancestors */
interface Placed {
    node: Node;
    path: string;
}

/** A token's value where a theme sets it, with the state path of that leaf */
interface Setting {
    value: string;
    statePath: string;
}

/** The string a node's `theme` gives the token at a dotted path, or undefined */
function themeValue(node: Node, token: string): string | undefined {
    let value: unknown = node[RESERVED_KEYS.theme];
    for (const step of token.split('.')) {
        if (!isObject(value as JsonValue)) return undefined;
        value = (value as JsonObject)[step];
    }
    return typeof value === 'string' ? value : undefined;
}

/** true when a colour stays the same in every mode: it names no token */
function fixed(value: string): boolean {
    return referencesOf(value).length === 0;
}

/**
 * Checks the surface and text colours a node's `theme` fixes. `SUI-THEME-FIXED` for a fixed surface colour while the
 * text colour it sits under follows the theme, or a fixed text colour while the surface base follows it: one mode
 * may then draw the text in the colour of the surface (a fixed light panel under the dark mode's light text). When
 * both are fixed, the pair is measured as a theme's is: below 4.5:1 is `SUI-THEME-CONTRAST`, naming the leaf of the
 * node and the leaf that sets the other colour. The nearest theme that sets a token, the node's or an ancestor's,
 * decides; a token no theme on the way sets follows the theme
 */
function checkFixedColours(node: Node, path: string, ancestors: readonly Placed[], errors: BuildError[]): void {
    if (!isObject(node[RESERVED_KEYS.theme] as JsonValue)) return;
    const leaf = (at: string, token: string): string => `${at}.${RESERVED_KEYS.theme}.${token}`;
    const effective = (token: string): Setting | undefined => {
        for (const holder of [{ node, path }, ...[...ancestors].reverse()]) {
            const value = themeValue(holder.node, token);
            if (value !== undefined) return { value, statePath: leaf(holder.path, token) };
        }
        return undefined;
    };
    const unfixed = (token: string, other: string): void => {
        errors.push(buildError('SUI-THEME-FIXED', { component: node.component, path, token, other, statePath: leaf(path, token) }));
    };
    const measure = (token: string, own: string, other: Setting): void => {
        const ratio = contrastRatio(own, other.value);
        if (ratio === undefined || ratio >= MIN_CONTRAST) return;
        errors.push(
            buildError('SUI-THEME-CONTRAST', {
                token: leaf(path, token),
                other: other.statePath,
                statePath: leaf(path, token),
                actual: Math.floor(ratio * 100) / 100,
                limit: MIN_CONTRAST
            })
        );
    };
    const text = effective(TEXT_TOKEN);
    const textFixed = text !== undefined && fixed(text.value);
    for (const token of SURFACE_TOKENS) {
        const own = themeValue(node, token);
        if (own === undefined || !fixed(own)) continue;
        if (!textFixed) {
            unfixed(token, TEXT_TOKEN);
            continue;
        }
        for (const textToken of TEXT_TOKENS) {
            const partner = effective(textToken);
            if (partner !== undefined && fixed(partner.value)) measure(token, own, partner);
        }
    }
    const surface = effective(SURFACE_BASE);
    const surfaceFixed = surface !== undefined && fixed(surface.value);
    const ownSurface = themeValue(node, SURFACE_BASE);
    for (const textToken of TEXT_TOKENS) {
        const own = themeValue(node, textToken);
        if (own === undefined || !fixed(own)) continue;
        if (!surfaceFixed) {
            if (textToken === TEXT_TOKEN) unfixed(textToken, SURFACE_BASE);
            continue;
        }
        // A surface base the node fixes itself was measured against this text above
        if (ownSurface === undefined || !fixed(ownSurface)) measure(textToken, own, surface as Setting);
    }
}

/**
 * The colours drawn under or over a node's text that a node setting only its text keeps from the page theme: the
 * raised, sunken and overlay surfaces (a card, a well, a menu), the neutral soft fill (a hover, a soft avatar or chip)
 * and the inverse text (a tooltip draws it on the text colour)
 */
const TEXT_PARTNERS = ['color.surface.raised', 'color.surface.sunken', 'color.surface.overlay', 'color.neutral.soft', 'color.text.inverse'];

/** One mode of one theme of the document, as the whole token tree it draws with */
interface ModeTree {
    name: string;
    tree: TokenTree;
}

/** Every mode of every theme the document offers: `light`, `dark`, `contrast` and the themes' own, by theme */
function modeTrees(document: DocumentValidationContext['document']): ModeTree[] {
    const names = appThemeNames(document);
    const trees: ModeTree[] = [];
    for (const theme of names.length > 0 ? names : [undefined]) {
        const source = themeSource(document, theme);
        for (const mode of Object.keys(themeOverlays(source)['mode'] ?? {})) {
            trees.push({ name: theme === undefined ? mode : `${theme} ${mode}`, tree: themeTokens(source, { mode }) });
        }
    }
    return trees;
}

/** Lays the colour leaves of each theme, first to last, over a copy of the tree */
function withOverrides(tree: TokenTree, themes: readonly JsonObject[]): TokenTree {
    const result = structuredClone(tree);
    const lay = (target: TokenTree, source: JsonObject): void => {
        for (const [key, value] of Object.entries(source)) {
            if (typeof value === 'string') target[key] = value;
            else if (isObject(value)) {
                const existing = target[key];
                const next: TokenTree = typeof existing === 'object' ? existing : {};
                target[key] = next;
                lay(next, value);
            }
        }
    };
    for (const theme of themes) if (isObject(theme['color'] as JsonValue)) lay(result, { color: theme['color'] as JsonValue });
    return result;
}

/**
 * `SUI-THEME-INHERITED` for a node that sets its text colour while a colour of `TEXT_PARTNERS` that no theme on its
 * way sets meets that text below 4.5:1 in some mode, once per node naming every such colour and the lowest ratio: a bar that sets white text over its own dark surface still gets
 * the page's light hover fill, menu surface and tooltip colour. Each mode of each theme is measured with the themes of
 * the node and its ancestors laid over it
 */
function checkInheritedColours(node: Node, path: string, ancestors: readonly Placed[], modes: () => readonly ModeTree[], errors: BuildError[]): void {
    if (themeValue(node, TEXT_TOKEN) === undefined) return;
    const chain = [...ancestors, { node, path }];
    const partners = TEXT_PARTNERS.filter((token) => chain.every((holder) => themeValue(holder.node, token) === undefined));
    if (partners.length === 0) return;
    const themes = chain.map((holder) => holder.node[RESERVED_KEYS.theme]).filter((theme): theme is JsonObject => isObject(theme as JsonValue));
    const failing = new Set<string>();
    let worst: { ratio: number; mode: string } | undefined;
    for (const mode of modes()) {
        const tree = withOverrides(mode.tree, themes);
        const text = resolveLiteral(tree, TEXT_TOKEN);
        if (text === undefined) continue;
        for (const token of partners) {
            const other = resolveLiteral(tree, token);
            const ratio = other === undefined ? undefined : contrastRatio(text, other);
            if (ratio === undefined || ratio >= MIN_CONTRAST) continue;
            failing.add(token);
            if (worst === undefined || ratio < worst.ratio) worst = { ratio, mode: mode.name };
        }
    }
    if (worst === undefined) return;
    errors.push(
        buildError('SUI-THEME-INHERITED', {
            component: node.component,
            path,
            token: TEXT_TOKEN,
            other: partners.filter((token) => failing.has(token)).join(', '),
            name: worst.mode,
            actual: Math.floor(worst.ratio * 100) / 100,
            limit: MIN_CONTRAST,
            statePath: `${path}.${RESERVED_KEYS.theme}.${TEXT_TOKEN}`
        })
    );
}

function shapeOf(library: ComponentLibrary, component: string): Shape | undefined {
    if (!Object.hasOwn(library, component)) return undefined;
    const entry = library[component];
    return entryShape(entry);
}

function walk(root: Node, rootPath: string, library: ComponentLibrary, visitNode: (node: Node, path: string, ancestors: readonly Placed[]) => void): void {
    const ancestors: Placed[] = [];
    const visit = (node: Node, path: string): void => {
        visitNode(node, path, ancestors);
        ancestors.push({ node, path });
        for (const child of nodeChildren(node, path, shapeOf(library, node.component))) {
            visit(child.node as Node, child.path);
        }
        ancestors.pop();
    };
    visit(root, rootPath);
}

/**
 * Checks the `theme` object of every node of the resolved `app` tree and of each composed tree. A node may override
 * semantic and component tokens only: a path in `palette`, `scale` or `font` is `SUI-THEME-LAYER` (naming the
 * component and node), a path that is not a token `SUI-THEME-TOKEN`, a value of the wrong type or with injection
 * characters `SUI-THEME-VALUE`, and a reference to an unknown token, against the layer direction or in a cycle among
 * the node's own overrides `SUI-THEME-REF`, a fixed surface or text colour whose partner follows the theme the warning
 * `SUI-THEME-FIXED`, a fixed pair below 4.5:1 the warning `SUI-THEME-CONTRAST`, and a text colour that a surface, fill or
 * tooltip colour the node keeps from the theme does not read against the warning `SUI-THEME-INHERITED`. A value may reference tokens (`"{color.success.base}"`). The state path of
 * each error is the path of the leaf below the node's `theme`
 */
export function validateNodeThemes(context: DocumentValidationContext, components: readonly ComponentToken[]): BuildError[] {
    const errors: BuildError[] = [];
    const types = typeTable(components);
    let modes: ModeTree[] | undefined;
    const allModes = (): readonly ModeTree[] => (modes ??= modeTrees(context.document));
    const check = (node: Node, path: string, ancestors: readonly Placed[]): void => {
        checkTheme(node, path, types, errors);
        checkFixedColours(node, path, ancestors, errors);
        checkInheritedColours(node, path, ancestors, allModes, errors);
        // A node's presentation is the defaults of its subtree, checked against the library as a theme's are
        if (Object.hasOwn(node, RESERVED_KEYS.presentation)) {
            errors.push(...nodePresentationProblems(String(node.component), node[RESERVED_KEYS.presentation], `${path}.${RESERVED_KEYS.presentation}`, context.library));
        }
        // A node's suggested values are its own component's look values, chosen below the theme
        if (Object.hasOwn(node, RESERVED_KEYS.suggested)) {
            errors.push(...nodeSuggestedProblems(String(node.component), node[RESERVED_KEYS.suggested], `${path}.${RESERVED_KEYS.suggested}`, context.library));
        }
    };
    walk(context.tree.node, APP_PATH, context.library, check);
    for (const [name, tree] of Object.entries(context.screens ?? {})) walk(tree.node, `$.screens.${name}`, context.library, check);
    for (const [name, tree] of Object.entries(context.composed ?? {})) walk(tree.node, `$.composed.${name}`, context.library, check);
    return errors;
}
