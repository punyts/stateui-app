import { UNSET, labelOf, layoutView, layoutWrite } from './layoutSection.js';
import type { NodeRead } from './reads.js';

const PATH = '$.screens.home.children.body';

function node(settings: Record<string, unknown>, more: Record<string, unknown> = {}): NodeRead {
    return { path: PATH, settings, component: { layout: true }, parentLayout: null, childPlacements: {}, ...more } as unknown as NodeRead;
}

describe('layoutView', () => {
    it('should show the layout type with its settings, each drawn by its kind', () => {
        // Arrange
        const info = node({ layout: { type: 'row', gap: 'sm', wrap: true } });

        // Act
        const view = layoutView(info, { notSet: 'Not set' });

        // Assert
        expect(view.layoutHidden).toBe(false);
        expect(view.typeValue).toBe('row');
        expect(view.settings['f_gap']).toMatchObject({ label: 'Gap', choiceHidden: false, choice: 'sm' });
        expect(view.settings['f_gap']?.options[UNSET]).toEqual({ _label: 'Not set' });
        expect(view.settings['f_wrap']).toMatchObject({ switchHidden: false, checked: true });
        expect(view.settings['f_collapseBelow']).toMatchObject({ label: 'Collapse below', choice: UNSET });
        expect(view.placeHidden).toBe(true);
    });

    it('should show the fields its parent places it by, and no layout for a part that lays none out', () => {
        // Arrange
        const info = node({ placement: { grow: 2 } }, { component: { layout: false }, parentLayout: 'row' });

        // Act
        const view = layoutView(info);

        // Assert
        expect(view.layoutHidden).toBe(true);
        expect(view.placeHidden).toBe(false);
        expect(view.places['f_grow']).toMatchObject({ numberHidden: false, number: 2, min: 0, max: 12 });
        expect(view.places['f_basis']).toMatchObject({ textHidden: false, text: '' });
    });
});

describe('layoutWrite', () => {
    it('should set a layout setting and take it out when it is no longer set, with the way back', () => {
        // Arrange
        const info = node({ layout: { type: 'row', gap: 'sm' } });

        // Act
        const set = layoutWrite(info, { setting: 'align', value: 'center' });
        const unset = layoutWrite(info, { setting: 'gap', value: UNSET });

        // Assert
        expect(set).toEqual({
            what: 'layoutChange',
            operations: [{ op: 'set', path: `${PATH}.layout`, value: { type: 'row', gap: 'sm', align: 'center' } }],
            back: [{ op: 'set', path: `${PATH}.layout`, value: { type: 'row', gap: 'sm' } }]
        });
        expect(unset?.operations).toEqual([{ op: 'set', path: `${PATH}.layout`, value: { type: 'row' } }]);
    });

    it('should write nothing for a setting left as it is, such as a field of a part with no layout drawn again with nothing set', () => {
        // Act
        const unset = layoutWrite(node({}), { setting: 'gap', value: UNSET });
        const same = layoutWrite(node({ layout: { type: 'row', gap: 'sm' } }), { setting: 'gap', value: 'sm' });

        // Assert
        expect(unset).toBeNull();
        expect(same).toBeNull();
    });

    it('should change the type, keeping the settings and children placements the new type has', () => {
        // Arrange
        const info = node({ layout: { type: 'row', gap: 'sm', justify: 'end' } }, { childPlacements: { a: { grow: 1, height: '4rem' }, b: { height: '2rem' } } });

        // Act
        const write = layoutWrite(info, { type: 'grid' });

        // Assert
        expect(write?.operations).toEqual([
            { op: 'set', path: `${PATH}.layout`, value: { type: 'grid', gap: 'sm' } },
            { op: 'set', path: `${PATH}.children.a.placement`, value: { height: '4rem' } }
        ]);
        expect(write?.back).toEqual([
            { op: 'set', path: `${PATH}.children.a.placement`, value: { grow: 1, height: '4rem' } },
            { op: 'set', path: `${PATH}.layout`, value: { type: 'row', gap: 'sm', justify: 'end' } }
        ]);
    });

    it('should set a placement field as a number, removing the placement on the way back when there was none', () => {
        // Arrange
        const info = node({}, { parentLayout: 'column' });

        // Act
        const write = layoutWrite(info, { place: 'grow', value: '3' });
        const same = layoutWrite(info, { place: 'grow', value: '' });

        // Assert
        expect(write).toEqual({
            what: 'placeChange',
            operations: [{ op: 'set', path: `${PATH}.placement`, value: { grow: 3 } }],
            back: [{ op: 'remove', path: `${PATH}.placement` }]
        });
        expect(same).toBeNull();
    });

    it('should name a property in words', () => {
        // Act and Assert
        expect(labelOf('_minWidth')).toBe('Min width');
    });
});
