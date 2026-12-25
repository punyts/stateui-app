import { report } from '@punyts/core';
import { defineComponent } from '@punyts/stateui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentLibrary } from '../../core/resolve/index.js';
import { applyLinks, runtimePath, resolveRowLinks } from '../../core/index.js';
import { parseShape } from '../../core/shape/index.js';
import { DEFAULT_TOKENS } from '../../core/theme/index.js';
import type { Shape } from '../../core/shape/index.js';
import type { AppDocument } from '../../core/types.js';
import { mountApp, registerMountStep } from './index.js';
import type { MountedApp } from './index.js';

function shapeOf(properties: Record<string, unknown>, events: string[] = []): Shape {
    const result = parseShape({ summary: 'Fixture', properties, events }, 'fixture.state.json');
    if (!result.shape) throw new Error(JSON.stringify(result.errors));
    return result.shape;
}

const library: ComponentLibrary = {
    panel: {
        tier: 'root',
        tag: 'x-mount-panel',
        shape: shapeOf({ children: { type: 'map', items: 'string', default: {} } })
    },
    label: {
        tier: 'root',
        tag: 'x-mount-label',
        shape: shapeOf({ text: { type: 'string', default: '' }, mood: { type: 'string', default: 'plain', reflect: true } })
    },
    button: {
        tier: 'root',
        tag: 'x-mount-button',
        shape: shapeOf({ enabled: { type: 'boolean', default: true } }, ['press'])
    },
    records: {
        tier: 'root',
        tag: 'x-mount-records',
        shape: shapeOf({ title: { type: 'string', default: '' }, row: { type: 'node', row: true } })
    },
    rows: {
        tier: 'root',
        tag: 'x-mount-rows',
        shape: shapeOf({ row: { type: 'node', row: true }, slots: { type: 'any', runtime: true, default: {} } })
    },
    shell: {
        tier: 'root',
        tag: 'x-mount-shell',
        shape: shapeOf({ body: { type: 'node' } })
    },
    greeting: {
        tier: 'composed',
        tree: { component: 'label', text: 'Hello' }
    }
};

defineComponent({
    tag: 'x-mount-panel',
    template: '<sui-node repeat="{{ $k,$i,$v in $.children }}" key="{{ $k }}" state="{{ $v }}"></sui-node>'
});
defineComponent({ tag: 'x-mount-label', template: '<p>{{ $.text }}</p>' });
defineComponent({ tag: 'x-mount-button', template: '<b>button</b>' });
defineComponent({
    tag: 'x-mount-rows',
    template: '<sui-node repeat="{{ $k,$i,$v in $.slots }}" key="{{ $k }}" state="{{ $v }}"></sui-node>'
});
defineComponent({ tag: 'x-mount-shell', template: '<sui-node state=".body"></sui-node>' });
defineComponent({ tag: 'x-mount-records', template: '<i>{{ $.title }}</i>' });

/** A second library that names the same components with its own tags, as another app in the page may */
const loudLibrary: ComponentLibrary = {
    panel: { tier: 'root', tag: 'x-loud-panel', shape: shapeOf({ children: { type: 'map', items: 'string', default: {} } }) },
    label: { tier: 'root', tag: 'x-loud-label', shape: shapeOf({ text: { type: 'string', default: '' }, mood: { type: 'string', default: 'plain' } }) }
};
defineComponent({
    tag: 'x-loud-panel',
    template: '<sui-node repeat="{{ $k,$i,$v in $.children }}" key="{{ $k }}" state="{{ $v }}"></sui-node>'
});
defineComponent({ tag: 'x-loud-label', template: '<strong>{{ $.text }}</strong>' });

/** Every text node below `root`, crossing shadow roots */
function textOf(root: ParentNode): string {
    let text = '';
    for (const child of Array.from(root.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) text += child.textContent ?? '';
        else if (child instanceof Element) {
            text += child.shadowRoot ? textOf(child.shadowRoot) : '';
            text += textOf(child);
        }
    }
    return text;
}

function find(root: ParentNode, tag: string): Element | undefined {
    for (const candidate of Array.from(root.querySelectorAll('*'))) {
        if (candidate.localName === tag) return candidate;
        const inner = candidate.shadowRoot ? find(candidate.shadowRoot, tag) : undefined;
        if (inner) return inner;
    }
    return undefined;
}

function freshHost(): HTMLElement {
    return document.body.appendChild(document.createElement('div'));
}

const panel = (children: Record<string, unknown>) => ({ component: 'panel', children }) as AppDocument['app'];

describe('mountApp in Chromium', () => {
    const apps: MountedApp[] = [];
    let errorSpy: ReturnType<typeof vi.spyOn>;

    function start(host: Element, doc: AppDocument, hooks = {}): MountedApp {
        const app = mountApp(host, doc, library, hooks);
        apps.push(app);
        return app;
    }

    beforeEach(() => {
        errorSpy = vi.spyOn(report, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        for (const app of apps.splice(0)) app.dispose();
        errorSpy.mockRestore();
        document.body.replaceChildren();
    });

    it('should render the document and change the DOM when state is written', () => {
        // Arrange
        const host = freshHost();
        const doc: AppDocument = {
            data: { name: 'Ada' },
            app: panel({ hello: { component: 'label', '<-text': '$.data.name' }, fixed: { component: 'greeting' } })
        };

        // Act
        const app = start(host, doc);
        const before = textOf(host);
        app.store?.set('$.data.name', 'Grace');

        // Assert
        expect(app.errors).toEqual([]);
        expect(before).toContain('Ada');
        expect(before).toContain('Hello');
        expect(textOf(host)).toContain('Grace');
        expect(host.querySelector('ui-app-root')).not.toBeNull();
    });

    it('should leave the document unchanged', () => {
        // Arrange
        const host = freshHost();
        const doc: AppDocument = { data: { name: 'Ada' }, app: panel({ hello: { component: 'label', '<-text': '$.data.name' } }) };
        const copy = structuredClone(doc);

        // Act
        const app = start(host, doc);
        app.store?.set('$.data.name', 'Grace');

        // Assert
        expect(doc).toEqual(copy);
    });

    it('should create the empty theme, the default locale and the runtime branch', () => {
        // Arrange
        const host = freshHost();

        // Act
        const app = start(host, { app: panel({}) });
        const store = app.store;

        // Assert
        // The active presentation starts empty; `narrow` follows the page's width (the test page is narrow)
        expect(store?.get('$.theme')).toEqual({ tokens: DEFAULT_TOKENS, active: { mode: 'light', brand: 'default', motion: 'full' }, presentation: {}, narrow: expect.any(Boolean) });
        expect(store?.get('$.locale')).toBe('en');
        expect(store?.get('$.runtime.nodes')).toEqual({});
        expect(store?.get('$.runtime.icons')).toEqual({});
        expect(store?.get('$.runtime.empty')).toEqual({});
    });

    it('should write the device the host names to $.runtime.device, and a random one when it names none', () => {
        // Arrange
        const named = freshHost();
        const unnamed = freshHost();

        // Act
        const app = mountApp(named, { app: panel({}) }, library, {}, { device: 'client-7' });
        const other = start(unnamed, { app: panel({}) });

        // Assert
        expect(app.store?.get('$.runtime.device')).toBe('client-7');
        expect(other.store?.get('$.runtime.device')).toMatch(/^[0-9a-f]{16}$/);
        app.dispose();
    });

    it("should start $.runtime.icons with the document's own icons", () => {
        // Arrange
        const host = freshHost();
        const icons = { chat: { outline: ['M4 5h16v11H9l-5 4z'] } };

        // Act
        const app = start(host, { app: panel({}), icons });

        // Assert
        expect(app.store?.get('$.runtime.icons')).toEqual(icons);
    });

    it('should take the locale from the document and never the runtime branch', () => {
        // Arrange
        const host = freshHost();

        // Act
        const app = start(host, { locale: 'de', app: panel({}), data: {} });

        // Assert
        expect(app.store?.get('$.locale')).toBe('de');
        expect(app.store?.get('$.runtime.nodes')).toEqual({});
    });

    it('should protect the shared empty record', () => {
        // Arrange
        const host = freshHost();
        const app = start(host, { app: panel({}) });

        // Act
        const written = app.store?.set('$.runtime.empty.x', 1);

        // Assert
        expect(written).toBe(false);
        expect(app.store?.get('$.runtime.empty')).toEqual({});
    });

    it('should render nothing and return SUI-NODE-UNKNOWN with the state path for an unknown component', () => {
        // Arrange
        const host = freshHost();
        const doc: AppDocument = { app: panel({ ghost: { component: 'ghost' } }) };

        // Act
        const app = start(host, doc);

        // Assert
        expect(app.store).toBeUndefined();
        expect(app.errors.map((error) => [error.code, error.statePath])).toContainEqual(['SUI-NODE-UNKNOWN', '$.app.children.ghost']);
        expect(host.childNodes).toHaveLength(0);
    });

    it('should change the store when the on.press set command runs', () => {
        // Arrange
        const host = freshHost();
        const doc: AppDocument = {
            data: { saved: false },
            app: panel({ save: { component: 'button', on: { press: { command: 'set', target: '$.data.saved', value: true } } } })
        };
        const app = start(host, doc);
        const button = find(host, 'x-mount-button');

        // Act
        button?.dispatchEvent(new CustomEvent('press', { bubbles: true, composed: true }));

        // Assert
        expect(button).toBeDefined();
        expect(app.store?.get('$.data.saved')).toBe(true);
    });

    it('should write the reflected properties of the shape as attributes', () => {
        // Arrange
        const host = freshHost();

        // Act
        start(host, { app: panel({ hello: { component: 'label', text: 'x', mood: 'danger' } }) });

        // Assert
        expect(find(host, 'x-mount-label')?.getAttribute('mood')).toBe('danger');
    });

    it('should unlink, unmount and leave no state for a second app on a fresh host', () => {
        // Arrange
        const first = freshHost();
        const second = freshHost();
        const one = start(first, { data: { name: 'One' }, app: panel({ hello: { component: 'label', '<-text': '$.data.name' } }) });

        // Act
        one.dispose();
        one.dispose();
        const two = start(second, { data: { name: 'Two' }, app: panel({ hello: { component: 'label', '<-text': '$.data.name' } }) });

        // Assert
        expect(first.querySelector('ui-app-root')).toBeNull();
        expect(textOf(first)).toBe('');
        expect(textOf(second)).toContain('Two');
        expect(two.store?.get('$.data.name')).toBe('Two');
        expect(one.store?.get('$.data.name')).toBe('One');
        one.store?.set('$.data.name', 'Changed');
        expect(textOf(second)).toContain('Two');
    });

    it('should render two apps on different libraries side by side, and keep one working when the other is disposed', () => {
        // Arrange
        const first = freshHost();
        const second = freshHost();
        const one = start(first, { app: panel({ hello: { component: 'label', text: 'One', mood: 'danger' } }) });

        // Act
        const two = mountApp(second, { app: panel({ hello: { component: 'label', text: 'Two', mood: 'danger' } }) }, loudLibrary, {});
        apps.push(two);
        one.store?.set('$.app.children.more', { component: 'label', text: 'More' });

        // Assert
        expect(find(first, 'x-mount-label')?.getAttribute('mood')).toBe('danger');
        expect(find(first, 'x-loud-label')).toBeUndefined();
        expect(textOf(first)).toContain('More');
        expect(find(second, 'x-loud-label')?.hasAttribute('mood')).toBe(false);
        expect(find(second, 'x-mount-label')).toBeUndefined();

        // Act
        two.dispose();
        one.store?.set('$.app.children.hello.component', 'button');

        // Assert
        expect(find(first, 'x-mount-button')).toBeDefined();
        expect(textOf(first)).toContain('More');
        expect(errorSpy).not.toHaveBeenCalled();
    });

    it('should not call the hooks of a disposed app', () => {
        // Arrange
        const host = freshHost();
        const onRaised = vi.fn();
        const app = start(host, { app: panel({ send: { component: 'button', '@id': 'send' } }) }, { onRaised });
        const button = find(host, 'x-mount-button');
        app.dispose();

        // Act
        button?.dispatchEvent(new CustomEvent('press', { bubbles: true, composed: true }));

        // Assert
        expect(onRaised).not.toHaveBeenCalled();
    });

    it('should run registered steps and let them replace the theme and locale', () => {
        // Arrange
        const host = freshHost();
        const dispose = vi.fn();
        const remove = registerMountStep('test', {
            prepare: (context) => {
                context.state.theme = { tokens: { color: { text: 'red' } }, active: { mode: 'dark' } };
                context.state.locale = 'fr';
            },
            start: () => dispose
        });

        // Act
        const app = start(host, { app: panel({}) });
        remove();
        app.dispose();

        // Assert
        expect(app.store?.get('$.theme.active.mode')).toBe('dark');
        expect(app.store?.get('$.locale')).toBe('fr');
        expect(dispose).toHaveBeenCalledOnce();
    });

    it('should stop before rendering when a step throws', () => {
        // Arrange
        const host = freshHost();
        const remove = registerMountStep('broken', {
            prepare: () => {
                throw new Error('nope');
            }
        });

        // Act
        const app = start(host, { app: panel({}) });
        remove();

        // Assert
        expect(app.store).toBeUndefined();
        expect(app.errors.map((error) => error.code)).toEqual(['SUI-RUN-BINDING']);
        expect(host.childNodes).toHaveLength(0);
    });

    it('should keep a $row link of a row template in the tree and apply no link for it', () => {
        // Arrange
        const host = freshHost();
        const doc: AppDocument = {
            data: { name: 'Ada' },
            app: { component: 'records', '<-title': '$.data.name', row: { component: 'label', '<-text': '$row.name' } } as AppDocument['app']
        };

        // Act
        const app = start(host, doc);
        const template = app.store?.get<Record<string, unknown>>('$.app.row');

        // Assert
        expect(app.errors).toEqual([]);
        expect(template?.['<-text']).toBe('$row.name');
        expect(app.store?.get('$.app.title')).toBe('Ada');
    });

    it('should render the rows of a list whose row template has $row links and sits directly in a node slot', () => {
        // Arrange
        const host = freshHost();
        const doc: AppDocument = {
            data: { records: [{ name: 'Ada' }, { name: 'Grace' }, { name: 'Lin' }] },
            app: { component: 'shell', body: { component: 'rows', row: { component: 'label', '<-text': '$row.name' } } } as AppDocument['app']
        };

        // Act
        const remove = registerMountStep('rows', {
            start: ({ store }) => {
                const template = store.get<Record<string, unknown>>('$.app.body.row');
                const pool = `${runtimePath('$.app.body')}.slots`;
                const segments = pool.split('.');
                for (let length = 3; length <= segments.length; length++) {
                    const prefix = segments.slice(0, length).join('.');
                    if (store.get(prefix) === undefined) store.set(prefix, {});
                }
                [0, 1, 2].forEach((index) => {
                    const path = `${pool}.${index}`;
                    const rewritten = resolveRowLinks(template as never, `${path}.row`, { path });
                    store.set(path, rewritten.tree);
                    store.link(`${path}.row`, `$.data.records.${index}`);
                    expect(applyLinks(store, rewritten.links)).toEqual([]);
                });
                store.delete('$.app.body.slots');
                store.link('$.app.body.slots', pool);
            }
        });
        const app = start(host, doc);
        remove();

        // Assert
        expect(app.errors).toEqual([]);
        expect(textOf(host)).toContain('Ada');
        expect(textOf(host)).toContain('Grace');
        expect(textOf(host)).toContain('Lin');
    });

    describe('writeNode', () => {
        const DOC: AppDocument = Object.freeze({
            data: Object.freeze({ total: 'ten', other: 'eleven' }),
            app: Object.freeze(panel({ stat: Object.freeze({ component: 'label', '<-text': '$.data.total' }) }))
        }) as AppDocument;
        const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

        it('should link a node swapped in for a linked node', async () => {
            // Arrange
            const host = freshHost();
            const app = start(host, JSON.parse(JSON.stringify(DOC)) as AppDocument);

            // Act
            const errors = app.writeNode('$.app.children.stat', { component: 'label', '<-text': '$.data.other' } as never);
            await tick();

            // Assert
            expect(errors).toEqual([]);
            expect(app.store?.get('$.app.children.stat.text' as never)).toBe('eleven');
            expect(textOf(host)).toContain('eleven');
        });

        it('should expand a composed component and fill defaults in a written node', async () => {
            // Arrange
            const host = freshHost();
            const app = start(host, JSON.parse(JSON.stringify(DOC)) as AppDocument);

            // Act
            const errors = app.writeNode('$.app.children.hi', { component: 'greeting' } as never);
            await tick();

            // Assert
            expect(errors).toEqual([]);
            expect(app.store?.get('$.app.children.hi.mood' as never)).toBe('plain');
            expect(textOf(host)).toContain('Hello');
        });

        it('should remove a node and its links', () => {
            // Arrange
            const host = freshHost();
            const app = start(host, JSON.parse(JSON.stringify(DOC)) as AppDocument);

            // Act
            const removed = app.removeNode('$.app.children.stat');
            app.store?.set('$.data.total' as never, 'changed' as never);

            // Assert
            expect(removed).toBe(true);
            expect(app.store?.get('$.app.children.stat' as never)).toBeUndefined();
            expect(textOf(host)).not.toContain('changed');
        });

        it('should apply a link refused for a missing target once the target is written', async () => {
            // Arrange
            const host = freshHost();
            const app = start(host, JSON.parse(JSON.stringify(DOC)) as AppDocument);
            const errors = app.writeNode('$.app.children.stat', { component: 'label', '<-text': '$.data.later' } as never);
            await tick();

            // Act
            app.store?.set('$.data.later' as never, 'arrived' as never);
            await tick();

            // Assert
            expect(errors.map((error) => error.code)).toEqual(['SUI-LINK-MISSING']);
            expect(app.store?.get('$.app.children.stat.text' as never)).toBe('arrived');
            expect(textOf(host)).toContain('arrived');
            app.store?.set('$.data.later' as never, 'changed' as never);
            await tick();
            expect(textOf(host)).toContain('changed');
        });

        it('should apply a link refused for a missing target once the whole data branch that holds it is replaced', async () => {
            // Arrange
            const host = freshHost();
            const app = start(host, JSON.parse(JSON.stringify(DOC)) as AppDocument);
            app.writeNode('$.app.children.stat', { component: 'label', '<-text': '$.data.books.first' } as never);
            await tick();

            // Act
            app.store?.set('$.data' as never, { total: 'ten', books: { first: 'Dune' } } as never);
            await tick();

            // Assert
            expect(app.store?.get('$.app.children.stat.text' as never)).toBe('Dune');
            expect(textOf(host)).toContain('Dune');
        });

        it('should not apply a waiting link of a node removed before its target appears', async () => {
            // Arrange
            const host = freshHost();
            const app = start(host, JSON.parse(JSON.stringify(DOC)) as AppDocument);
            app.writeNode('$.app.children.stat', { component: 'label', '<-text': '$.data.later' } as never);
            app.removeNode('$.app.children.stat');

            // Act
            app.store?.set('$.data.later' as never, 'arrived' as never);
            await tick();

            // Assert
            expect(app.store?.get('$.app.children.stat' as never)).toBeUndefined();
            expect(textOf(host)).not.toContain('arrived');
        });

        it('should refuse a node outside the app tree or under a missing parent', () => {
            // Arrange
            const host = freshHost();
            const app = start(host, JSON.parse(JSON.stringify(DOC)) as AppDocument);

            // Act
            const outside = app.writeNode('$.data.x', { component: 'label' } as never);
            const orphan = app.writeNode('$.app.children.none.children.x', { component: 'label' } as never);

            // Assert
            expect(outside.map((error) => error.code)).toEqual(['SUI-RUN-WRITE']);
            expect(orphan.map((error) => error.code)).toEqual(['SUI-RUN-WRITE']);
        });
    });
});

describe('mountApp with a shape component in Chromium', () => {
    // A fixture shape and a fixture slot that names it: no drawing component exists in this library
    const shapes: ComponentLibrary = {
        ...library,
        dot: { tier: 'shape', shape: shapeOf({ r: { type: 'number', default: 4 } }) },
        sketch: {
            tier: 'root',
            tag: 'x-mount-sketch',
            shape: (() => {
                const result = parseShape({ summary: 'Fixture', properties: { mark: { type: 'node', childComponents: ['dot'] } } }, 'fixture.state.json');
                if (!result.shape) throw new Error(JSON.stringify(result.errors));
                return result.shape;
            })()
        }
    };
    defineComponent({ tag: 'x-mount-sketch', template: '<s>sketch</s>' });
    const apps: MountedApp[] = [];
    let errorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        errorSpy = vi.spyOn(report, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        for (const app of apps.splice(0)) app.dispose();
        errorSpy.mockRestore();
        document.body.replaceChildren();
    });

    it('should report a shape under panel once as SUI-NODE-CHILD and render no element', () => {
        // Arrange
        const host = freshHost();
        const doc: AppDocument = { app: panel({ hello: { component: 'label', text: 'Hi' }, spot: { component: 'dot' } }) };

        // Act
        const app = mountApp(host, doc, shapes);
        apps.push(app);

        // Assert
        expect(app.store).toBeUndefined();
        expect(app.errors.map((error) => ({ code: error.code, statePath: error.statePath }))).toEqual([
            { code: 'SUI-NODE-CHILD', statePath: '$.app.children.spot' }
        ]);
        expect(host.querySelectorAll('*')).toHaveLength(0);
    });

    it('should mount a shape in a slot that names it without an element for the shape', () => {
        // Arrange
        const host = freshHost();
        const doc: AppDocument = { app: { component: 'sketch', mark: { component: 'dot', r: 2 } } as AppDocument['app'] };

        // Act
        const app = mountApp(host, doc, shapes);
        apps.push(app);

        // Assert
        expect(app.errors).toEqual([]);
        expect(app.store?.get('$.app.mark' as never)).toEqual({ component: 'dot', r: 2 });
        expect(find(host, 'x-mount-sketch')).toBeDefined();
        expect(textOf(host)).toContain('sketch');
    });

    it('should refuse a written shape node that <sui-node> would render', async () => {
        // Arrange
        const host = freshHost();
        const app = mountApp(host, { app: panel({ hello: { component: 'label', text: 'Hi' } }) }, shapes);
        apps.push(app);

        // Act
        const errors = app.writeNode('$.app.children.spot', { component: 'dot' } as never);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        // Assert
        expect(errors.map((error) => ({ code: error.code, statePath: error.statePath }))).toEqual([
            { code: 'SUI-NODE-CHILD', statePath: '$.app.children.spot' }
        ]);
        expect(app.store?.get('$.app.children.spot' as never)).toBeUndefined();
        expect(errorSpy).not.toHaveBeenCalled();
    });
});
