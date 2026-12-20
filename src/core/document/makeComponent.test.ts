import { componentMakeRequest, makeComponent, makeable } from './makeComponent.js';

describe('makeComponent', () => {
    it('should keep the stored values in the tree and move what reads the app to the node, exposing both', () => {
        // Arrange
        const part = {
            component: 'panel',
            '@id': 'priceBox',
            placement: { grow: 1 },
            layout: { type: 'column', gap: 'sm' },
            children: {
                title: { component: 'text', textRole: 'heading', _text: 'Price' },
                amount: { component: 'text', '@id': 'amount', '<-_text': '$.data.cart.total' },
                note: { component: 'text', _text: 'For {{ $.data.cart.count }} items' },
                buy: { component: 'button', _title: 'Buy', on: { press: [{ command: 'navigate', screen: 'checkout' }] } }
            }
        };

        // Act
        const made = makeComponent('price-box', part);

        // Assert
        expect(made.tree).toEqual({
            component: 'panel',
            layout: { type: 'column', gap: 'sm' },
            children: {
                title: { component: 'text', textRole: 'heading', _text: 'Price' },
                amount: { component: 'text' },
                note: { component: 'text' },
                buy: { component: 'button', _title: 'Buy' }
            }
        });
        expect(made.node).toEqual({
            component: 'price-box',
            placement: { grow: 1 },
            '@id': 'priceBox',
            children: {
                amount: { '@id': 'amount', '<-_text': '$.data.cart.total' },
                note: { _text: 'For {{ $.data.cart.count }} items' },
                buy: { on: { press: [{ command: 'navigate', screen: 'checkout' }] } }
            }
        });
        expect(made.exposes).toEqual([
            { path: 'children.amount._text', description: 'amount text' },
            { path: 'children.note._text', description: 'note text' },
            { path: 'children.buy.on.press', description: 'buy on press' },
            { path: 'children.title._text', description: 'title text' },
            { path: 'children.buy._title', description: 'buy title' }
        ]);
    });

    it('should not change the part it is given', () => {
        // Arrange
        const part = { component: 'panel', children: { a: { component: 'text', '<-_text': '$.data.x.y' } } };
        const before = JSON.stringify(part);

        // Act
        makeComponent('x-box', part);

        // Assert
        expect(JSON.stringify(part)).toBe(before);
    });
});

describe('componentMakeRequest', () => {
    it('should make the request of a part inside a screen with the trimmed name, and none for a root or no name', () => {
        // Arrange
        const info = { path: '$.screens.home.children.box' };

        // Act
        const request = componentMakeRequest('app-1', info, '  price-box ');

        // Assert
        expect(request).toEqual({ app: 'app-1', path: '$.screens.home.children.box', name: 'price-box' });
        expect(componentMakeRequest('app-1', { path: '$.screens.home' }, 'price-box')).toBeNull();
        expect(componentMakeRequest('app-1', info, ' ')).toBeNull();
        expect(makeable('$.app.children.menu')).toBe(true);
        expect(makeable('$.app')).toBe(false);
    });
});
