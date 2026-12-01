import { describe, expect, it } from 'vitest';
import { STORE_LIBRARY } from '../assemble/fixtures/storeApp.js';
import type { BuildError } from '../errors/index.js';
import { createLogicEngine, createLogicIndex, readLogic } from '../logic/index.js';
import type { LogicFailure, LogicHost, LogicWrite } from '../logic/index.js';
import { resolveNode } from '../resolve/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { parseShape } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import type { AppDocument, JsonObject, JsonValue, Node } from '../types.js';
import { validateDocument } from '../validate/index.js';
import { checkNavigate, keptRoutes, pageHref, pagePathProblem, routeTo } from './index.js';
import type { RouteScreens, RouteState } from './index.js';

function shapeOf(properties: Record<string, unknown>, events: string[]): Shape {
    const result = parseShape({ summary: 'Test', properties, events, commands: [] }, 'test.state.json');
    if (result.shape === undefined) throw new Error('fixture shape');
    return result.shape;
}

const LIBRARY: ComponentLibrary = Object.freeze({
    ...STORE_LIBRARY,
    button: { tier: 'root', tag: 'ui-button', shape: shapeOf({ pressed: { type: 'boolean', default: false } }, ['press']) }
});

/** `home` takes no params; `product` takes a required `id` and an optional integer `qty` with a default */
const SCREENS: RouteScreens = Object.freeze({
    home: Object.freeze({}),
    product: Object.freeze({
        params: Object.freeze({
            id: Object.freeze({ type: 'string', required: true }),
            qty: Object.freeze({ type: 'integer', default: 1, validators: Object.freeze({ range: Object.freeze({ min: 1 }) }) })
        })
    })
});

const DOCUMENT = Object.freeze({
    app: { component: 'app' },
    screens: {
        home: { title: 'Home', root: { component: 'panel', children: { title: { component: 'text' }, go: { component: 'button' } } } },
        product: { title: 'Product', params: SCREENS['product']?.params, root: { component: 'panel' } }
    },
    start: 'home',
    data: { pick: '' }
}) as unknown as JsonObject;

/** The document with `value` written at the dotted `path` */
function documentWith(path: string, value: JsonValue): JsonObject {
    const copy = JSON.parse(JSON.stringify(DOCUMENT)) as JsonObject;
    const keys = path.split('.');
    const last = keys.pop() as string;
    let parent = copy as Record<string, JsonValue>;
    for (const key of keys) parent = parent[key] as Record<string, JsonValue>;
    parent[last] = value;
    return copy;
}

function codesAndPaths(errors: readonly BuildError[]): string[] {
    return errors.map((error) => `${error.code} ${error.statePath ?? ''}`);
}

/** A host over a plain map of paths, which records commits and failures */
function memoryHost(screens: RouteScreens | undefined) {
    const values = new Map<string, JsonValue>([['$.data.pick', '']]);
    const commits: LogicWrite[][] = [];
    const failures: LogicFailure[] = [];
    const host: LogicHost = {
        get: (path) => values.get(path),
        commit: (writes) => {
            commits.push(writes.map((write) => ({ ...write })));
            for (const write of writes) if (write.value !== undefined) values.set(write.path, write.value);
        },
        failed: (failure) => failures.push(failure),
        ...(screens === undefined ? {} : { screens: () => screens })
    };
    return { host, values, commits, failures };
}

describe('routeTo', () => {
    it('should lay the given params over the defaults of the screen', () => {
        expect(routeTo(SCREENS, 'product', { id: 'p2' })).toEqual({ screen: 'product', params: { id: 'p2', qty: 1 } });
        expect(routeTo(SCREENS, 'home', undefined)).toEqual({ screen: 'home', params: {} });
    });

    it('should refuse an unknown screen with the nearest names, and any screen in an app without screens', () => {
        expect(routeTo(SCREENS, 'prodcut', {})).toEqual({ reason: 'no screen is named "prodcut"; nearest: product' });
        expect(routeTo(undefined, 'home', {})).toEqual({ reason: 'the app has no screens, so it cannot navigate to "home"' });
    });

    it('should refuse params that are not declared, do not fit, fail validators or leave a required one out', () => {
        expect(routeTo(SCREENS, 'product', { id: 'p2', colour: 'red' })).toEqual({ reason: 'param "colour" is not declared on screen "product"' });
        expect(routeTo(SCREENS, 'product', { id: 2 })).toEqual({ reason: 'param "id" must be string on screen "product"' });
        expect(routeTo(SCREENS, 'product', { id: 'p2', qty: 0 })).toEqual({ reason: 'param "qty" fails its validators on screen "product"' });
        expect(routeTo(SCREENS, 'product', {})).toEqual({ reason: 'param "id" of screen "product" is required' });
        expect(routeTo(SCREENS, 'product', 'p2')).toEqual({ reason: 'the params of navigate must be an object' });
    });

    it('should copy the given params, so the route shares nothing with the command', () => {
        const given = { id: 'p2', tags: ['a'] } as JsonObject;
        const declared: RouteScreens = { product: { params: { id: { type: 'string' }, tags: { type: 'array' } } } };

        const route = routeTo(declared, 'product', given) as { params: JsonObject };
        (route.params['tags'] as JsonValue[]).push('b');

        expect(given['tags']).toEqual(['a']);
    });
});

describe('checkNavigate', () => {
    it('should check literal params and only the names of params known when the command runs', () => {
        expect(checkNavigate(SCREENS, 'product', { id: '$row.id' })).toBeUndefined();
        expect(checkNavigate(SCREENS, 'product', { code: '$row.id' })?.code).toBe('SUI-ROUTE-PARAMS');
        expect(checkNavigate(SCREENS, 'product', { id: 'p1', qty: 'two' })?.code).toBe('SUI-ROUTE-PARAMS');
        expect(checkNavigate(SCREENS, 'product', undefined)?.reason).toBe('param "id" of screen "product" is required');
        expect(checkNavigate(SCREENS, '{{ $trigger }}', { id: 3 })).toBeUndefined();
        expect(checkNavigate(SCREENS, 'cart', {})?.code).toBe('SUI-ROUTE-SCREEN');
    });
});

describe('navigate in the logic engine', () => {
    const logic = Object.freeze({
        rules: { open: { when: { path: '$.data.pick' }, do: [{ command: 'navigate', target: 'product', value: { id: '{{ $trigger }}' } }] } }
    }) as unknown as JsonObject;

    it('should write screen and params to $.route in one commit', () => {
        // Arrange
        const { host, values, commits } = memoryHost(SCREENS);
        const engine = createLogicEngine(readLogic(logic).logic, host);

        // Act
        values.set('$.data.pick', 'p2');
        engine.changes([{ path: '$.data.pick', value: 'p2' }]);

        // Assert
        expect(commits).toEqual([[{ path: '$.route', value: { screen: 'product', params: { id: 'p2', qty: 1 } } }]]);
    });

    it('should fail with the reason and write nothing for an unknown screen or params that do not fit', () => {
        // Arrange
        const unknown = memoryHost({ home: {} });
        const misfit = memoryHost(SCREENS);
        const zero = readLogic({
            rules: { open: { when: { path: '$.data.pick' }, do: [{ command: 'navigate', target: 'product', value: { id: '{{ $trigger }}', qty: 0 } }] } }
        }).logic;

        // Act
        createLogicEngine(readLogic(logic).logic, unknown.host).changes([{ path: '$.data.pick', value: 'p2' }]);
        createLogicEngine(zero, misfit.host).changes([{ path: '$.data.pick', value: 'p2' }]);

        // Assert
        expect(unknown.commits).toEqual([]);
        expect(unknown.failures.map((failure) => failure.reason)).toEqual(['no screen is named "product"']);
        expect(misfit.commits).toEqual([]);
        expect(misfit.failures.map((failure) => failure.reason)).toEqual(['param "qty" fails its validators on screen "product"']);
    });

    it('should fail in a host without screens', () => {
        const { host, commits, failures } = memoryHost(undefined);

        createLogicEngine(readLogic(logic).logic, host).changes([{ path: '$.data.pick', value: 'p2' }]);

        expect(commits).toEqual([]);
        expect(failures[0]?.reason).toBe('the app has no screens, so it cannot navigate to "product"');
    });

    it('should read navigate with a target that is a screen name, and triggers on $.route and $.screens', () => {
        const read = readLogic({
            rules: {
                back: { when: { path: '$.route.screen', is: 'cart' }, do: [{ command: 'navigate', target: 'home' }] },
                seen: { when: { path: '$.screens.home.children.go.pressed' }, do: [{ command: 'set', target: '$.data.pick', value: 'x' }] },
                bad: { when: { path: '$.data.pick' }, do: [{ command: 'navigate', value: {} }] }
            }
        });

        expect(read.errors.map((error) => error.statePath)).toEqual(['$.logic.rules.bad.do.0']);
    });
});

describe('the document check of navigate', () => {
    it('should report SUI-ROUTE-SCREEN and SUI-ROUTE-PARAMS in on entries of screens and the app node', () => {
        const document = documentWith('screens.home.root.children.go.on', {
            press: [
                { command: 'navigate', target: 'product', value: { id: 'p1' } },
                { command: 'navigate', target: 'cart' },
                { command: 'navigate', target: 'product', value: { id: 7 } }
            ]
        });

        const errors = validateDocument(document, LIBRARY).errors;

        expect(codesAndPaths(errors)).toEqual([
            'SUI-ROUTE-SCREEN $.screens.home.children.go.on.press.1',
            'SUI-ROUTE-PARAMS $.screens.home.children.go.on.press.2'
        ]);
    });

    it('should report navigate commands of the logic and a navigate in an app without screens', () => {
        const withLogic = documentWith('logic', { rules: { open: { when: { path: '$.data.pick' }, do: [{ command: 'navigate', target: 'product', value: { qty: 2 } }] } } });
        const single = { app: { component: 'panel', children: { go: { component: 'button', on: { press: { command: 'navigate', target: 'home' } } } } } };

        expect(codesAndPaths(validateDocument(withLogic, LIBRARY).errors)).toEqual(['SUI-ROUTE-PARAMS $.logic.rules.open.do.0']);
        expect(codesAndPaths(validateDocument(single, LIBRARY).errors)).toEqual(['SUI-ROUTE-SCREEN $.app.children.go.on.press']);
    });

    it('should read a $.screens path as a node path in its own screen and as a state path in the app node', () => {
        const inScreen = documentWith('screens.home.root.children.go.on', { press: { command: 'set', target: '$.screens.home.children.go.nope', value: 1 } });
        const inApp = documentWith('app.on', { 'notify.saved': { command: 'set', target: '$.screens.home.children.go.nope', value: 1 } });

        expect(codesAndPaths(validateDocument(inScreen, LIBRARY).errors)).toEqual(['SUI-ON-TARGET $.screens.home.children.go.on.press']);
        expect(codesAndPaths(validateDocument(inApp, LIBRARY).errors)).toEqual([]);
    });

    it('should check the screen a link or menu item names, with its params, in every screen', () => {
        // Arrange
        const library: ComponentLibrary = {
            ...LIBRARY,
            link: { tier: 'root', tag: 'ui-link', shape: shapeOf({ screen: { type: 'string', default: '' }, params: { type: 'object', default: {} } }, ['press']) }
        };
        const typo = documentWith('screens.product.root.children', { banner: { component: 'link', screen: 'prodcut' } });
        const params = documentWith('screens.home.root.children.go', { component: 'link', screen: 'product', params: { qty: 2 } });
        const good = documentWith('screens.home.root.children.go', { component: 'link', screen: 'product', params: { id: 'p1' } });
        const empty = documentWith('screens.product.root.children', { banner: { component: 'link', screen: '' } });

        // Act / Assert
        const typoErrors = validateDocument(typo, library).errors;
        expect(codesAndPaths(typoErrors)).toEqual(['SUI-ROUTE-SCREEN $.screens.product.children.banner.screen']);
        expect(typoErrors[0]?.message).toContain('product');
        expect(codesAndPaths(validateDocument(params, library).errors)).toEqual(['SUI-ROUTE-PARAMS $.screens.home.children.go.params']);
        expect(validateDocument(good, library).errors).toEqual([]);
        expect(validateDocument(empty, library).errors).toEqual([]);
    });

    it('should report a navigate without target as a malformed on entry', () => {
        const document = documentWith('screens.home.root.children.go.on', { press: { command: 'navigate' } });

        expect(codesAndPaths(validateDocument(document, LIBRARY).errors)).toContain('SUI-ON-SHAPE $.screens.home.children.go.on.press');
    });
});

describe('#key in a logic index with screens', () => {
    const app = DOCUMENT as unknown as AppDocument;
    // An app node that holds nodes, to show the order the index looks in
    const shell = resolveNode({ component: 'panel', children: { title: { component: 'text' }, banner: { component: 'text' } } } as Node, LIBRARY, {});
    const home = resolveNode(app.screens?.['home']?.root as Node, LIBRARY, {}, { path: '$.screens.home' });
    const trees = { home: { node: home.node, instances: home.instances } };

    it('should find the node of the current screen before the app node, and a key only in the app node there', () => {
        const index = createLogicIndex(shell, LIBRARY, undefined, { trees, current: () => 'home' });

        expect(index.resolve('#title')).toBe('$.screens.home.children.title');
        expect(index.resolve('#banner')).toBe('$.app.children.banner');
    });

    it('should prefer the app node without a current screen, and find a key only in a screen there', () => {
        const index = createLogicIndex(shell, LIBRARY, undefined, { trees });
        const elsewhere = createLogicIndex(shell, LIBRARY, undefined, { trees, current: () => 'product' });

        expect(index.resolve('#title')).toBe('$.app.children.title');
        expect(index.resolve('#go')).toBe('$.screens.home.children.go');
        expect(elsewhere.resolve('#title')).toBe('$.app.children.title');
    });

    it('should find a node of another screen while a different screen shows, after the current screen and the app node', () => {
        // Arrange
        const elsewhere = createLogicIndex(shell, LIBRARY, undefined, { trees, current: () => 'product' });

        // Act
        const found = elsewhere.resolve('#go');

        // Assert
        expect(found).toBe('$.screens.home.children.go');
    });
});

describe('routeTo: kept views', () => {
    /** `board` keeps its params: the app open and the zoom */
    const KEEPING: RouteScreens = Object.freeze({
        home: Object.freeze({}),
        board: Object.freeze({
            keep: true,
            params: Object.freeze({ app: Object.freeze({ type: 'string', default: '' }), zoom: Object.freeze({ type: 'number', default: 1 }) })
        })
    });

    it('should keep the params of a keeping screen and return to them on a navigate that names none', () => {
        // Arrange
        const first = routeTo(KEEPING, 'board', { app: 'shop', zoom: 2 });
        const away = routeTo(KEEPING, 'home', undefined, first as RouteState);

        // Act
        const back = routeTo(KEEPING, 'board', {}, away as RouteState);
        const named = routeTo(KEEPING, 'board', { app: 'blog' }, away as RouteState);

        // Assert
        expect(first).toEqual({ screen: 'board', params: { app: 'shop', zoom: 2 }, kept: { board: { app: 'shop', zoom: 2 } } });
        expect(away).toEqual({ screen: 'home', params: {}, kept: { board: { app: 'shop', zoom: 2 } } });
        expect(back).toEqual({ screen: 'board', params: { app: 'shop', zoom: 2 }, kept: { board: { app: 'shop', zoom: 2 } } });
        expect(named).toEqual({ screen: 'board', params: { app: 'blog', zoom: 1 }, kept: { board: { app: 'blog', zoom: 1 } } });
    });

    it('should leave a screen that does not keep its params as it was', () => {
        // Act
        const route = routeTo(SCREENS, 'product', { id: 'p2' }, { screen: 'home', params: {} });

        // Assert
        expect(route).toEqual({ screen: 'product', params: { id: 'p2', qty: 1 } });
    });

    it('should drop kept params of screens that are gone, no longer keep, or no longer fit', () => {
        // Act
        const kept = keptRoutes(KEEPING, { board: { app: 'shop', zoom: 2 }, home: {}, gone: { x: 1 } });
        const misfit = keptRoutes(KEEPING, { board: { zoom: 'far' } });

        // Assert
        expect(kept).toEqual({ board: { app: 'shop', zoom: 2 } });
        expect(misfit).toBeUndefined();
    });
});

describe('navigate to a page of the origin', () => {
    it('should fill a page target from the params and send the rest as the query', () => {
        // Arrange
        const params = { id: 'a b', next: '/x' };

        // Act
        const href = pageHref('/auth/{id}', params);

        // Assert
        expect(href).toBe('/auth/a%20b?next=%2Fx');
        expect(pageHref('/apps/{id}', {})).toEqual({ reason: 'the params has no text or number field "id" for the page' });
        expect(pageHref('/apps/../x', {})).toEqual({ reason: 'a page target has an empty, "." or ".." step' });
    });

    it('should refuse a page path that leaves the origin or carries a backslash', () => {
        // Act
        const problems = ['//evil.example/x', 'https://evil.example', '/a\b', '/ok?next=/x'].map(pagePathProblem);

        // Assert
        expect(problems.slice(0, 3).every((problem) => problem !== undefined)).toBe(true);
        expect(problems[3]).toBeUndefined();
    });

    it('should check a page target as a route and leave its params unchecked', () => {
        // Assert
        expect(checkNavigate(SCREENS, '/apps/{id}', { id: '$row.id' })).toBeUndefined();
        expect(checkNavigate(SCREENS, '$.data.next', undefined)).toBeUndefined();
        expect(checkNavigate(SCREENS, '/apps/./x', {})?.code).toBe('SUI-ROUTE-SCREEN');
        expect(checkNavigate(SCREENS, '/apps', 'p2')?.code).toBe('SUI-ROUTE-PARAMS');
    });

    it('should leave for the page after the transition commits, from a literal target or a path in state', () => {
        // Arrange
        const left: string[] = [];
        const logic = {
            rules: {
                open: { when: { path: '$.data.pick' }, do: [{ command: 'navigate', target: '/apps/{id}', value: { id: '{{ $trigger }}' } }] },
                next: { when: { path: '$.data.next' }, do: [{ command: 'navigate', target: '$.data.next' }] }
            }
        } as unknown as JsonObject;
        const { host, values } = memoryHost(SCREENS);
        const engine = createLogicEngine(readLogic(logic).logic, { ...host, leave: (path) => left.push(path) });

        // Act
        values.set('$.data.pick', 'p2');
        engine.changes([{ path: '$.data.pick', value: 'p2' }]);
        values.set('$.data.next', '/edit/p3?tab=a');
        engine.changes([{ path: '$.data.next', value: '/edit/p3?tab=a' }]);

        // Assert
        expect(left).toEqual(['/apps/p2', '/edit/p3?tab=a']);
        expect(values.get('$.route')).toBeUndefined();
    });

    it('should fail the transition when the host gives no way to leave the page', () => {
        // Arrange
        const logic = { rules: { open: { when: { path: '$.data.pick' }, do: [{ command: 'navigate', target: '/apps/{id}', value: { id: '{{ $trigger }}' } }] } } } as unknown as JsonObject;
        const { host, values, failures } = memoryHost(SCREENS);

        // Act
        values.set('$.data.pick', 'p2');
        createLogicEngine(readLogic(logic).logic, host).changes([{ path: '$.data.pick', value: 'p2' }]);

        // Assert
        expect(failures.map((failure) => failure.reason)).toEqual(['the app cannot leave its page for /apps/p2: its host gives no way to']);
    });
});
