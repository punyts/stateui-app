import { createStore } from '@punyts/state';
import { describe, expect, it } from 'vitest';
import type { ComponentLibrary } from '../resolve/index.js';
import { resolveNode } from '../resolve/index.js';
import { parseShape } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import type { Node } from '../types.js';
import { applyLinks, extractLinks, resolveRowLinks } from './index.js';

function shapeOf(properties: Record<string, unknown>): Shape {
    const result = parseShape({ summary: 'Test', properties }, 'test.state.json');
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

const LIBRARY: ComponentLibrary = {
    panel: { tier: 'root', tag: 'ui-panel', shape: shapeOf({}) },
    records: {
        tier: 'root',
        tag: 'ui-records',
        shape: shapeOf({
            current: { type: 'any', runtime: true, exposed: true, default: {} },
            concealed: { type: 'any', runtime: true, default: {} },
            title: { type: 'string', default: '', written: true },
            order: { type: 'string', default: 'asc' },
            row: { type: 'node', row: true }
        })
    },
    descriptionList: { tier: 'root', tag: 'ui-description-list', shape: shapeOf({ value: { type: 'any' }, other: { type: 'any' } }) }
};

describe('extractLinks with $peers', () => {
    it("should read what the peers have at a node's stored property from $.peers, and refuse one that is not stored", () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                board: { component: 'descriptionList', '@id': 'board', '<-other': '$peers.value' },
                list: { component: 'records', '<-title': '$peers#board.missing' }
            }
        };

        // Act
        const result = extract(app);

        // Assert
        expect(result.links).toEqual([{ statePath: '$.app.children.board', key: 'other', target: '$.peers.app__children__board__value', allowMissing: true }]);
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-LINK-MISSING']);
    });
});

function extract(app: Node) {
    const resolved = resolveNode(app, LIBRARY);
    expect(resolved.errors).toEqual([]);
    return extractLinks(resolved.node, { library: LIBRARY, instances: resolved.instances });
}

const ORDERS = '$.runtime.nodes.app.children.orders';

describe('extractLinks with node references', () => {
    it('should resolve #name.path to the runtime path of an exposed property', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                orders: { component: 'records', row: { component: 'descriptionList' } },
                other: { component: 'descriptionList' }
            }
        };
        (app.children as Record<string, Node>).orders = {
            component: 'records',
            children: { detail: { component: 'descriptionList', '<-value': '#orders.current.customer' } }
        } as Node;

        // Act
        const result = extract(app);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.links).toEqual([
            {
                statePath: '$.app.children.orders.children.detail',
                key: 'value',
                target: `${ORDERS}.current.customer`,
                allowMissing: true,
                exposed: `${ORDERS}.current`
            }
        ]);
    });

    it('should resolve #component.path to the nearest enclosing node of that component, so each copy reaches its own', () => {
        // Arrange
        const label = (): Node => ({ component: 'descriptionList', '<-value': '#records.current.page' });
        const app: Node = {
            component: 'panel',
            children: {
                one: { component: 'records', children: { foot: label() } } as Node,
                two: { component: 'records', children: { foot: label() } } as Node
            }
        };

        // Act
        const result = extract(app);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.links.map((link) => link.target)).toEqual([
            '$.runtime.nodes.app.children.one.current.page',
            '$.runtime.nodes.app.children.two.current.page'
        ]);
    });

    it('should take an enclosing component of that name before a node of that id elsewhere, and never the node itself by its component', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                source: { component: 'records', '@id': 'records', children: {} } as Node,
                other: { component: 'records', children: { foot: { component: 'descriptionList', '<-value': '#records.current.page' } } } as Node,
                self: { component: 'records', '<-title': '#records.current.name' } as Node
            }
        };

        // Act
        const result = extract(app);

        // Assert
        expect(result.links.map((link) => link.target)).toEqual(['$.runtime.nodes.app.children.other.current.page', '$.runtime.nodes.app.children.source.current.name']);
    });

    it('should apply a node reference before the runtime branch exists and follow the property once it is re-pointed', () => {
        // Arrange
        const result = extract({
            component: 'panel',
            children: {
                orders: {
                    component: 'records',
                    children: {
                        detail: { component: 'descriptionList', '<-value': '#orders.current.customer', '<-other': '#orders.current' }
                    }
                } as Node
            }
        });
        const store = createStore<unknown>({
            app: result.tree,
            data: { k1: { customer: 'Ada' } },
            runtime: { nodes: {}, empty: {} }
        });
        store.protect('$.runtime.empty');
        const detail = '$.app.children.orders.children.detail';

        // Act
        const errors = applyLinks(store, result.links);
        const before = store.get(`${detail}.value`);
        const write = store.set(`${detail}.value`, 'x');
        store.link(`${ORDERS}.current`, '$.data.k1');

        // Assert
        expect(result.errors).toEqual([]);
        expect(errors).toEqual([]);
        expect(before).toBeUndefined();
        expect(write).toBe(false);
        expect(store.get(`${detail}.value`)).toBe('Ada');
        expect(store.get(`${detail}.other`)).toEqual({ customer: 'Ada' });
    });

    it('should resolve .path against the own subtree', () => {
        const result = extract({ component: 'records', children: { x: { component: 'descriptionList' } }, '<-title': '.current.name' });

        expect(result.errors).toEqual([]);
        expect(result.links[0]?.target).toBe('$.runtime.nodes.app.current.name');
    });

    it('should refuse a link to a stored property of another node that the component does not write, a setting', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                notes: { component: 'records', '@id': 'notes' },
                preview: { component: 'descriptionList', '<-value': '#notes.order' }
            }
        };

        // Act
        const result = extract(app);

        // Assert
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([['SUI-LINK-SETTING', '$.app.children.preview']]);
        expect(result.links).toEqual([]);
    });

    it("should link a stored property of another node that it writes to that node's state path, both ways", () => {
        // Arrange
        const result = extract({
            component: 'panel',
            children: {
                notes: { component: 'records', title: 'Draft' },
                preview: { component: 'descriptionList', '<-value': '#notes.title' }
            }
        });
        const store = createStore<unknown>({ app: result.tree, data: {}, runtime: { nodes: {} } });

        // Act
        const errors = applyLinks(store, result.links);
        const before = store.get('$.app.children.preview.value');
        store.set('$.app.children.notes.title', 'Groceries');
        const followed = store.get('$.app.children.preview.value');
        store.set('$.app.children.preview.value', 'Errands');

        // Assert
        expect(result.errors).toEqual([]);
        expect(errors).toEqual([]);
        expect(result.links).toEqual([{ statePath: '$.app.children.preview', key: 'value', target: '$.app.children.notes.title', allowMissing: true }]);
        expect(before).toBe('Draft');
        expect(followed).toBe('Groceries');
        expect(store.get('$.app.children.notes.title')).toBe('Errands');
    });

    it('should report SUI-LINK-MISSING for a property that is not exposed, one that does not exist and a missing node', () => {
        const result = extract({
            component: 'records',
            '<-title': '.concealed',
            children: {
                a: { component: 'descriptionList', '<-value': '#records.concealed', '<-other': '#nobody.current' },
                b: { component: 'descriptionList', '<-value': '#app.nope' }
            }
        });

        expect(result.links).toEqual([]);
        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([
            ['SUI-LINK-MISSING', '$.app'],
            ['SUI-LINK-MISSING', '$.app.children.a'],
            ['SUI-LINK-MISSING', '$.app.children.a'],
            ['SUI-LINK-MISSING', '$.app.children.b']
        ]);
    });

    it('should report SUI-LINK-TARGET for climbing, absolute app and other node references', () => {
        const result = extract({
            component: 'descriptionList',
            '<-value': '..current',
            '<-other': '$.app.children.orders.current'
        });

        expect(result.errors.map((error) => [error.code, error.statePath])).toEqual([
            ['SUI-LINK-TARGET', '$.app'],
            ['SUI-LINK-TARGET', '$.app']
        ]);
    });

    it('should return node references as written without a library', () => {
        const { links } = extractLinks({ component: 'x', '<-a': '#orders.current' });

        expect(links[0]?.target).toBe('#orders.current');
    });

    it('should resolve relative references in a row template against the owner', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                orders: {
                    component: 'records',
                    row: { component: 'descriptionList', '<-value': '.current.id', '<-other': '$row.name' }
                }
            }
        };

        // Act
        const result = extract(app);

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.links.map((link) => link.target)).toEqual([`${ORDERS}.current.id`, '$row.name']);
    });

    it('should resolve relative references of a slot against the owner chain when one is given', () => {
        // Arrange
        const resolved = resolveNode({ component: 'panel', children: { orders: { component: 'records' } } }, LIBRARY);
        const frames = [
            { path: '$.app', key: 'app', node: resolved.node as never, instances: [] },
            { path: '$.app.children.orders', key: 'orders', node: (resolved.node.children as never as Record<string, never>).orders, instances: [] }
        ];
        const slot: Node = { component: 'descriptionList', '<-value': '#orders.current.id', '<-other': '$row.name' };

        // Act
        const result = resolveRowLinks(slot, `${ORDERS}.slots.3.row`, {
            library: LIBRARY,
            owner: frames,
            path: `${ORDERS}.slots.3`
        });

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.links.map((link) => link.target)).toEqual([`${ORDERS}.current.id`, `${ORDERS}.slots.3.row.name`]);
    });

    it('should keep a reference to a node of the row for each slot, and resolve it against the slot', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                orders: {
                    component: 'records',
                    row: {
                        component: 'panel',
                        children: {
                            inner: { component: 'records', '@id': 'inner' },
                            detail: { component: 'descriptionList', '<-value': '#inner.current', '<-other': '#orders.current' }
                        }
                    }
                }
            }
        };
        const slot = `${ORDERS}.slots.3`;

        // Act
        const mounted = extract(app);
        const resolved = resolveRowLinks(
            { component: 'panel', children: { inner: { component: 'records', '@id': 'inner' }, detail: { component: 'descriptionList', '<-value': '#inner.current' } } },
            `${slot}.row`,
            { library: LIBRARY, path: slot }
        );

        // Assert
        expect(mounted.links.find((link) => link.key === 'value')).toEqual({ statePath: `${'$.app.children.orders.row'}.children.detail`, key: 'value', target: '#inner.current', row: true });
        expect(mounted.links.find((link) => link.key === 'other')?.target).toBe(`${ORDERS}.current`);
        expect(resolved.errors).toEqual([]);
        expect(resolved.links.map((link) => link.target)).toEqual([`${slot}.children.inner.current`]);
    });

    it("should leave the links of a slot's own row templates as written", () => {
        // Arrange
        const slot = `${ORDERS}.slots.3`;
        const row: Node = { component: 'records', row: { component: 'descriptionList', '<-value': '$row.name' } };

        // Act
        const result = resolveRowLinks(row, `${slot}.row`, { library: LIBRARY, path: slot });

        // Assert
        expect(result.links).toEqual([]);
        expect((result.tree.row as Record<string, unknown>)['<-value']).toBe('$row.name');
    });
});

describe('a link by node reference', () => {
    it('should follow a re-pointed current', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                orders: { component: 'records', children: { detail: { component: 'descriptionList', '<-value': '#orders.current.customer' } } }
            }
        };
        const { links } = extract(app);
        const store = createStore<Record<string, unknown>>({
            data: { orders: { k1: { customer: 'Ada' }, k2: { customer: 'Grace' } } },
            app: { children: { orders: { children: { detail: {} } } } },
            runtime: { nodes: { app: { children: { orders: {} } } } }
        });
        store.link(`${ORDERS}.current`, '$.data.orders.k1');

        // Act
        const errors = applyLinks(store, links);
        const first = store.get('$.app.children.orders.children.detail.value');
        store.link(`${ORDERS}.current`, '$.data.orders.k2');

        // Assert
        expect(errors).toEqual([]);
        expect(first).toBe('Ada');
        expect(store.get('$.app.children.orders.children.detail.value')).toBe('Grace');
    });
});
