import { describe, expect, it } from 'vitest';
import { resolveNode } from '../resolve/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { parseShape } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import type { Node } from '../types.js';
import { parseTarget, readEntry, validateOn } from './index.js';

function shapeOf(properties: Record<string, unknown>, events: string[] = [], commands: string[] = []): Shape {
    const result = parseShape({ summary: 'Test', properties, events, commands }, 'test.state.json');
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

const LIBRARY: ComponentLibrary = {
    button: {
        tier: 'root',
        tag: 'ui-button',
        shape: shapeOf({ _title: { type: 'string', kind: 'content', default: 'Go' }, pressed: { type: 'boolean', default: false } }, ['press'])
    },
    toolbar: { tier: 'root', tag: 'ui-toolbar', shape: shapeOf({ align: { type: 'string', default: 'start' } }) },
    form: {
        tier: 'root',
        tag: 'ui-form',
        shape: shapeOf({ note: { type: 'string', default: '' } }, ['submitted'], ['submit', 'reset'])
    },
    modal: {
        tier: 'root',
        tag: 'ui-modal',
        shape: shapeOf({ body: { type: 'node' }, footer: { type: 'node' } }, ['close'], ['open', 'close'])
    },
    orderEditor: {
        tier: 'composed',
        tree: {
            component: 'modal',
            on: { close: { command: 'reset', target: '.body.children.form' } },
            body: { component: 'toolbar', children: { form: { component: 'form' } } },
            footer: {
                component: 'toolbar',
                children: {
                    save: { component: 'button', on: { press: { command: 'submit', target: '#orderEditor.body.children.form' } } },
                    cancel: { component: 'button', on: { press: { command: 'close', target: '$parent' } } }
                }
            }
        }
    }
};

function check(app: Node) {
    const resolved = resolveNode(app, LIBRARY);
    expect(resolved.errors).toEqual([]);
    return validateOn(resolved, LIBRARY);
}

function button(on: unknown): Node {
    return { component: 'toolbar', children: { b: { component: 'button', on } as Node } };
}

describe('validateOn', () => {
    it('should accept the order editor placed at two depths', () => {
        const app: Node = {
            component: 'toolbar',
            children: {
                one: { component: 'orderEditor' },
                inner: { component: 'toolbar', children: { two: { component: 'orderEditor' } } }
            }
        };

        expect(check(app)).toEqual([]);
    });

    it('should accept set and toggle', () => {
        const errors = check(
            button({
                press: [
                    { command: 'set', target: '$.data.name', value: 'x' },
                    { command: 'toggle', target: '.pressed' }
                ]
            })
        );

        expect(errors).toEqual([]);
    });

    it('should accept the request commands with the id in value or from, and refuse one with a target or no id', () => {
        // Arrange
        const good = button({
            press: [
                { command: 'request.approve', value: 'r-1' },
                { command: 'request.reject', value: { id: 'r-1', note: 'Not now' } },
                { command: 'request.withdraw', from: '$.data.picked' }
            ]
        });
        const bad = button({ press: [{ command: 'request.approve', target: 'r-1', value: 'r-1' }, { command: 'request.reject' }] });

        // Act
        const accepted = check(good);
        const refused = check(bad);

        // Assert
        expect(accepted).toEqual([]);
        expect(refused.map((error) => [error.code, error.statePath])).toEqual([
            ['SUI-ON-SHAPE', '$.app.children.b.on.press.0'],
            ['SUI-ON-SHAPE', '$.app.children.b.on.press.1']
        ]);
    });

    it('should accept undo and redo alone, and refuse one with a target, value or from', () => {
        // Arrange
        const good = button({ press: [{ command: 'undo' }, { command: 'redo' }] });
        const bad = button({ press: [{ command: 'undo', target: '.pressed' }, { command: 'redo', value: 1 }, { command: 'undo', from: '$.data.picked' }] });

        // Act
        const accepted = check(good);
        const refused = check(bad);

        // Assert
        expect(accepted).toEqual([]);
        expect(refused.map((error) => error.statePath)).toEqual([
            '$.app.children.b.on.press.0',
            '$.app.children.b.on.press.1',
            '$.app.children.b.on.press.2'
        ]);
    });

    it('should accept a component command on an absolute target', () => {
        const app: Node = {
            component: 'toolbar',
            children: { f: { component: 'form' }, b: { component: 'button', on: { press: { command: 'submit', target: '$.app.children.f' } } } }
        };

        expect(check(app)).toEqual([]);
    });

    it('should pick the nearest of two ancestors with the same key', () => {
        const app: Node = {
            component: 'toolbar',
            children: {
                box: {
                    component: 'toolbar',
                    children: {
                        box: {
                            component: 'toolbar',
                            children: { f: { component: 'form' }, b: { component: 'button', on: { press: { command: 'submit', target: '#box.children.f' } } } }
                        }
                    }
                }
            }
        };

        expect(check(app)).toEqual([]);
    });

    it('should find the nearer box when only the nearer one holds the path', () => {
        const app: Node = {
            component: 'toolbar',
            children: {
                box: {
                    component: 'toolbar',
                    children: {
                        f: { component: 'form' },
                        box: { component: 'toolbar', children: { b: { component: 'button', on: { press: { command: 'submit', target: '#box.children.f' } } } } }
                    }
                }
            }
        };

        const errors = check(app);

        expect(errors.map((error) => error.code)).toEqual(['SUI-ON-TARGET']);
    });

    it('should report an unknown ancestor key as SUI-ON-TARGET with the entry path', () => {
        const errors = check(button({ press: { command: 'submit', target: '#nobody.f' } }));

        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: 'SUI-ON-TARGET', statePath: '$.app.children.b.on.press' });
        expect(errors[0]?.message).toMatch(/; no node of this tree has the key or @id "nobody": write that node first, or in the same call$/);
    });

    it('should say which node a #name target found when it does not declare the property', () => {
        const app: Node = { component: 'toolbar', children: { b: { component: 'button', on: { press: { command: 'set', target: '#other.nowhere', value: true } } } as Node, other: { component: 'button' } as Node } };

        const errors = check(app);

        expect(errors[0]?.message).toMatch(/; \$\.app\.children\.other is a button, which has no property nowhere$/);
    });

    it('should reject dot climbing', () => {
        const errors = check(button({ press: { command: 'submit', target: '..x' } }));

        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: 'SUI-ON-TARGET', statePath: '$.app.children.b.on.press' });
    });

    it('should report a bad event', () => {
        const errors = check(button({ hover: { command: 'set', target: '.pressed', value: true } }));

        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: 'SUI-ON-EVENT', statePath: '$.app.children.b.on.hover' });
    });

    it('should accept an app event on the root node only', () => {
        const rejected = { 'sync.rejected': { command: 'set', target: '$.data.rejected', value: true } };
        const root: Node = { component: 'toolbar', on: rejected, children: { b: { component: 'button', on: rejected } } };

        const errors = check(root);

        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: 'SUI-ON-EVENT', statePath: '$.app.children.b.on.sync.rejected' });
    });

    it('should report a bad command on the target component', () => {
        const app: Node = {
            component: 'toolbar',
            children: { f: { component: 'form' }, b: { component: 'button', on: { press: { command: 'open', target: '$.app.children.f' } } } }
        };

        const errors = check(app);

        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: 'SUI-ON-COMMAND', statePath: '$.app.children.b.on.press' });
    });

    it('should report a literal command value that is not a key of the commandValues map', () => {
        // Arrange
        const region = parseShape(
            {
                summary: 'Region',
                commands: ['show'],
                commandValues: { show: 'messages' },
                properties: { messages: { type: 'map', items: 'string', default: { fallback: 'Saved' } } }
            },
            'region.state.json'
        ).shape as Shape;
        const library: ComponentLibrary = { ...LIBRARY, region: { tier: 'root', tag: 'ui-region', shape: region } };
        const app = (messages: unknown, value: unknown): Node => ({
            component: 'toolbar',
            children: {
                r: { component: 'region', ...(messages === undefined ? {} : { messages }) } as Node,
                b: { component: 'button', on: { press: { command: 'show', target: '$.app.children.r', value } } } as Node
            }
        });
        const run = (node: Node): string[] => validateOn(resolveNode(node, library), library).map((error) => error.code);

        // Act
        const known = run(app({ saved: 'Saved' }, 'saved'));
        const unknown = validateOn(resolveNode(app({ saved: 'Saved' }, 'nope'), library), library);
        const fromDefault = run(app(undefined, 'fallback'));
        const path = run(app({ saved: 'Saved' }, '$.data.key'));

        // Assert
        expect(known).toEqual([]);
        expect(unknown).toHaveLength(1);
        expect(unknown[0]).toMatchObject({ code: 'SUI-ON-VALUE', statePath: '$.app.children.b.on.press' });
        expect(fromDefault).toEqual([]);
        expect(path).toEqual([]);
    });

    it('should check a screen command aimed at the app node against the app tree', () => {
        // Arrange
        const region = parseShape(
            {
                summary: 'Region',
                commands: ['show'],
                commandValues: { show: 'messages' },
                properties: { messages: { type: 'map', items: 'string', default: { saved: 'Saved' } } }
            },
            'region.state.json'
        ).shape as Shape;
        const library: ComponentLibrary = { ...LIBRARY, region: { tier: 'root', tag: 'ui-region', shape: region } };
        const appTree = resolveNode({ component: 'toolbar', children: { r: { component: 'region' } as Node } }, library);
        const screen = (command: string, target: string, value: string): Node =>
            ({ component: 'button', on: { press: { command, target, value } } }) as Node;
        const run = (node: Node, app = appTree): string[] =>
            validateOn(resolveNode(node, library), library, { path: '$.screens.home.root', app }).map((error) => error.code);

        // Act
        const known = run(screen('show', '$.app.children.r', 'saved'));
        const unknownValue = run(screen('show', '$.app.children.r', 'nope'));
        const unknownCommand = run(screen('submit', '$.app.children.r', 'saved'));
        const missing = run(screen('show', '$.app.children.gone', 'saved'));
        const withoutApp = validateOn(resolveNode(screen('show', '$.app.children.r', 'nope'), library), library, {
            path: '$.screens.home.root'
        });

        // Assert
        expect(known).toEqual([]);
        expect(unknownValue).toEqual(['SUI-ON-VALUE']);
        expect(unknownCommand).toEqual(['SUI-ON-COMMAND']);
        expect(missing).toEqual(['SUI-ON-TARGET']);
        expect(withoutApp).toEqual([]);
    });

    it('should refuse a template in a command value, which an on entry writes as its text', () => {
        // Arrange
        const templated = button({ press: [{ command: 'set', target: '$.data.at', value: '{{ nowMs() }}' }] });
        const nested = button({ press: [{ command: 'set', target: '$.data.ask', value: { at: '{{ nowMs() }}' } }] });
        const plain = button({ press: [{ command: 'set', target: '$.data.ask', value: { at: 1, go: 'open' } }] });

        // Act
        const codes = [templated, nested, plain].map((node) => check(node).map((error) => error.code));

        // Assert
        expect(codes).toEqual([['SUI-ON-TEMPLATE'], ['SUI-ON-TEMPLATE'], []]);
    });

    it('should report a missing target node and a missing provider', () => {
        const missing = check(button({ press: { command: 'submit', target: '.children.nope' } }));
        const provider = check(button({ press: { command: 'submit', target: '$parent' } }));

        expect(missing.map((error) => error.code)).toEqual(['SUI-ON-TARGET']);
        expect(provider.map((error) => error.code)).toEqual(['SUI-ON-TARGET']);
    });

    it('should report a set that does not target a declared property', () => {
        const errors = check(button({ press: { command: 'set', target: '.nothing', value: 1 } }));

        expect(errors.map((error) => error.code)).toEqual(['SUI-ON-TARGET']);
    });

    it('should accept set with from, and report a from that names no value or sits beside value', () => {
        // Arrange / Act
        const good = check(
            button({
                press: [
                    { command: 'set', target: '$.data.name', from: '.pressed' },
                    { command: 'set', target: '$.data.title', from: '$.data.pick' }
                ]
            })
        );
        const unknown = check(button({ press: { command: 'set', target: '$.data.name', from: '.nothing' } }));
        const node = check(button({ press: { command: 'set', target: '$.data.name', from: '$parent' } }));
        const both = check(button({ press: { command: 'set', target: '$.data.name', from: '$.data.a', value: 1 } }));

        // Assert
        expect(good).toEqual([]);
        expect(unknown.map((error) => error.code)).toEqual(['SUI-ON-TARGET']);
        expect(node.map((error) => error.code)).toEqual(['SUI-ON-TARGET']);
        expect(both[0]?.statePath).toBe('$.app.children.b.on.press');
    });

    it('should report a malformed on entry with its state path', () => {
        const notMap = check(button('press'));
        const bad = check(button({ press: 'close' }));
        const empty = check(button({ press: [] }));
        const item = check(button({ press: [{ command: 'set', target: '.pressed', value: true }, { target: '.x' }] }));
        const extra = check(button({ press: { command: 'submit', color: 1 } }));

        expect(notMap[0]?.statePath).toBe('$.app.children.b.on');
        expect(bad[0]?.statePath).toBe('$.app.children.b.on.press');
        expect(empty[0]?.statePath).toBe('$.app.children.b.on.press');
        expect(item[0]?.statePath).toBe('$.app.children.b.on.press.1');
        expect(extra[0]?.statePath).toBe('$.app.children.b.on.press');
    });
});

describe('parseTarget and readEntry', () => {
    it('should read the four target forms', () => {
        expect(parseTarget('#a.b.c')).toEqual({ form: 'named', name: 'a', segments: ['b', 'c'] });
        expect(parseTarget('#a')).toEqual({ form: 'named', name: 'a', segments: [] });
        expect(parseTarget('.a.b')).toEqual({ form: 'own', segments: ['a', 'b'] });
        expect(parseTarget('$parent')).toEqual({ form: 'parent' });
        expect(parseTarget('$.app.x')).toEqual({ form: 'absolute', segments: ['app', 'x'] });
    });

    it('should refuse climbing and odd forms', () => {
        for (const text of ['..x', '...x', '.', '$.', '$.a..b', 'x', '$row.', '$row..x', '^', '#a..b']) {
            expect(parseTarget(text)).toBeUndefined();
        }
    });

    it('should read one command or a list', () => {
        expect(readEntry({ command: 'close' })).toEqual([{ command: 'close' }]);
        expect(readEntry([{ command: 'a', value: 0 }])).toEqual([{ command: 'a', value: 0 }]);
        expect(readEntry(null)).toBeUndefined();
    });
});

describe('validateOn: key bindings', () => {
    it('should accept a key chord on any node and refuse one that is no chord', () => {
        // Arrange
        const app: Node = {
            component: 'toolbar',
            on: { 'key.mod+plus': { command: 'set', target: '$.data.zoom', value: 2 }, 'key.escape': { command: 'set', target: '$.data.open', value: false } },
            children: { b: { component: 'button', on: { 'key.shift+plus': { command: 'set', target: '$.data.zoom', value: 1 } } } }
        };

        // Act
        const errors = check(app);

        // Assert
        expect(errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-ON-KEY', '$.app.children.b.on.key.shift+plus']]);
        expect(errors[0]?.message).toContain('key.shift+plus');
    });
});

describe('validateOn: key release bindings', () => {
    it('should accept a keyup chord on any node and refuse one that is no chord', () => {
        // Arrange
        const app: Node = {
            component: 'toolbar',
            on: { 'keyup.space': { command: 'set', target: '$.data.panning', value: false } },
            children: { b: { component: 'button', on: { 'keyup.tab': { command: 'set', target: '$.data.zoom', value: 1 } } } }
        };

        // Act
        const errors = check(app);

        // Assert
        expect(errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-ON-KEY', '$.app.children.b.on.keyup.tab']]);
    });
});
