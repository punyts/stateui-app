import { describe, expect, it } from 'vitest';
import { extractLinks } from '../links/index.js';
import type { ComponentLibrary } from '../resolve/index.js';
import { resolveNode } from '../resolve/index.js';
import { parseShape, validateNode } from '../shape/index.js';
import type { Shape } from '../shape/index.js';
import type { Node } from '../types.js';
import { checkTree } from '../validate/tree.js';
import { namedNodes, parseTarget, pathsOfId } from './index.js';

function shapeOf(properties: Record<string, unknown>): Shape {
    const result = parseShape({ summary: 'Test', properties }, 'test.state.json');
    expect(result.errors).toEqual([]);
    return result.shape as Shape;
}

const FIELD = shapeOf({ value: { type: 'string', default: '', written: true }, label: { type: 'string', default: '' } });
const LIBRARY: ComponentLibrary = {
    panel: { tier: 'root', tag: 'ui-panel', shape: shapeOf({}) },
    field: { tier: 'root', tag: 'ui-field', shape: FIELD }
};

function resolved(app: Node) {
    const result = resolveNode(app, LIBRARY);
    expect(result.errors).toEqual([]);
    return result;
}

describe('ids and #name references', () => {
    it('should read #name.path as a named target', () => {
        // Arrange
        const text = '#signIn.busy';

        // Act
        const target = parseTarget(text);

        // Assert
        expect(target).toEqual({ form: 'named', name: 'signIn', segments: ['busy'] });
    });

    it('should no longer read the old ^name form', () => {
        // Arrange
        const text = '^signIn.busy';

        // Act
        const target = parseTarget(text);

        // Assert
        expect(target).toBeUndefined();
    });

    it('should resolve #name to the node whose @id it is, wherever the node is keyed', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                form: { component: 'panel', children: { email: { component: 'field', '@id': 'username' } } },
                echo: { component: 'field', '<-value': '#username.value' }
            }
        };
        const tree = resolved(app);

        // Act
        const result = extractLinks(tree.node, { library: LIBRARY, instances: tree.instances });

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.links.map((link) => link.target)).toEqual(['$.app.children.form.children.email.value']);
    });

    it('should name a node with an @id by that id only, not by its key', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                email: { component: 'field', '@id': 'username' },
                echo: { component: 'field', '<-value': '#email.value' }
            }
        };
        const tree = resolved(app);

        // Act
        const result = extractLinks(tree.node, { library: LIBRARY, instances: tree.instances });

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-LINK-MISSING']);
    });

    it('should accept the metadata keys a definition may carry and refuse values that do not fit', () => {
        // Arrange
        const node: Node = {
            component: 'field',
            '@id': 'password',
            '@secret': ['value'],
            '@transient': true,
            '@local': ['nothing'],
            '@other': true
        };

        // Act
        const errors = validateNode(FIELD, node, '$.app');

        // Assert
        expect(errors.map((error) => `${error.code} ${error.statePath}`)).toEqual(['SUI-NODE-META $.app.@local', 'SUI-NODE-NAME $.app.@other']);
    });

    it('should accept an @history of "none" or of declared properties, and refuse any other', () => {
        // Arrange
        const accepted: Node[] = [
            { component: 'field', '@history': 'none' },
            { component: 'field', '@history': ['value'] }
        ];
        const wrong: Node[] = [
            { component: 'field', '@history': true },
            { component: 'field', '@history': 'all' },
            { component: 'field', '@history': ['missing'] }
        ];

        // Act
        const fine = accepted.flatMap((node) => validateNode(FIELD, node, '$.app'));
        const refused = wrong.map((node) => validateNode(FIELD, node, '$.app').map((error) => error.code));

        // Assert
        expect(fine).toEqual([]);
        expect(refused).toEqual([['SUI-NODE-META'], ['SUI-NODE-META'], ['SUI-NODE-META']]);
    });

    it('should accept an @share of declared properties to the peers of a path, and refuse any other', () => {
        // Arrange
        const shared: Node = { component: 'field', '@share': { value: 'peers of .label' } };
        const wrong: Node[] = [
            { component: 'field', '@share': { missing: 'peers of .label' } },
            { component: 'field', '@share': { value: 'everyone' } },
            { component: 'field', '@share': {} },
            { component: 'field', '@share': true }
        ];

        // Act
        const accepted = validateNode(FIELD, shared, '$.app');
        const refused = wrong.map((node) => validateNode(FIELD, node, '$.app').map((error) => error.code));

        // Assert
        expect(accepted).toEqual([]);
        expect(refused).toEqual([['SUI-NODE-META'], ['SUI-NODE-META'], ['SUI-NODE-META'], ['SUI-NODE-META']]);
    });

    it('should refuse an @id that two nodes of one tree carry', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                first: { component: 'field', '@id': 'name' },
                second: { component: 'field', '@id': 'name' }
            }
        };
        const tree = resolved(app);

        // Act
        const errors = checkTree(tree.node, tree.instances, '$.app', LIBRARY, undefined, {});

        // Assert
        expect(errors.map((error) => `${error.code} ${error.statePath}`)).toEqual(['SUI-NODE-ID-TWICE $.app.children.second']);
    });

    it('should resolve many #name links in a large tree to the node each names', () => {
        // Arrange
        const children: Record<string, Node> = {};
        for (let index = 0; index < 400; index += 1) {
            children[`field${index}`] = { component: 'field' };
            children[`echo${index}`] = { component: 'field', '<-value': `#field${index}.value` };
        }
        const tree = resolved({ component: 'panel', children });

        // Act
        const result = extractLinks(tree.node, { library: LIBRARY, instances: tree.instances });

        // Assert
        expect(result.errors).toEqual([]);
        expect(result.links).toHaveLength(400);
        expect(result.links[399]).toMatchObject({ statePath: '$.app.children.echo399', key: 'value', target: '$.app.children.field399.value' });
    });

    it('should leave a #name link that two nodes answer to unresolved, as the walk does', () => {
        // Arrange
        const app: Node = {
            component: 'panel',
            children: {
                left: { component: 'panel', children: { email: { component: 'field' } } },
                right: { component: 'panel', children: { email: { component: 'field' } } },
                echo: { component: 'field', '<-value': '#email.value' }
            }
        };
        const tree = resolved(app);

        // Act
        const result = extractLinks(tree.node, { library: LIBRARY, instances: tree.instances });

        // Assert
        expect(result.errors.map((error) => error.code)).toEqual(['SUI-LINK-MISSING']);
    });

    it('should find the nodes of an id from its index as pathsOfId does, in the same order', () => {
        // Arrange
        const root = resolved({
            component: 'panel',
            children: {
                one: { component: 'field', '@id': 'email' },
                two: { component: 'panel', children: { email: { component: 'field' } } },
                three: { component: 'field' }
            }
        }).node;
        const named = namedNodes();
        const frame = { node: root, path: '$.app', key: 'app', instances: [] };

        // Act
        const found = named(frame, 'email').map((each) => each.path);
        const none = named(frame, 'nobody');

        // Assert
        expect(found).toEqual(pathsOfId(root, '$.app', 'email'));
        expect(found).toEqual(['$.app.children.one', '$.app.children.two.children.email']);
        expect(none).toEqual([]);
    });
});
