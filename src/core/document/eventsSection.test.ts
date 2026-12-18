import type { Scope } from './editInfo.js';
import { eventsView, eventsWrite } from './eventsSection.js';
import type { EventsHeld } from './eventsSection.js';
import { UNSET } from './layoutSection.js';
import type { NodeRead } from './reads.js';
import type { SectionWrite } from './sections.js';

const PATH = '$.screens.home.children.go';
const WORDS = { whenPressed: 'When pressed', goTo: 'Go to {screen}', actNavigate: 'Go to a screen', actAdd: 'Add…', actUndo: 'Undo', actRedo: 'Redo', actRemoveAt: 'Remove action {n} of {event}', actUpAt: 'Move action {n} up', actRuns: 'Runs {unit}', actRemove: 'Remove', rulesRemove: 'Remove {units}?' };

function node(on?: unknown): NodeRead {
    return { path: PATH, id: 'go', settings: { component: 'button', ...(on !== undefined && { on }) }, component: { events: ['press'], properties: { pressed: { type: 'boolean' } } } } as unknown as NodeRead;
}

function scope(more: Partial<Scope> = {}): Scope {
    return {
        screens: [{ name: 'about', title: 'About', params: [], needs: [] }],
        datasets: [], parts: [], row: null, own: [], links: {}, name: 'go', suggested: 'go', parent: null, component: 'button',
        commands: [], commandValues: {}, commandNeeds: {}, takenNames: [], namedBy: [], units: [], unitNames: [], computed: [],
        ...more
    } as Scope;
}

describe('eventsView', () => {
    it('should show the press with its actions as sentences and Add… last', () => {
        // Arrange
        const info = node({ press: { command: 'navigate', target: 'about' } });

        // Act
        const view = eventsView(info, scope(), null, WORDS);

        // Assert
        const lines = Object.values(view.lines);
        expect(lines.map((line) => [line.titleHidden, line.aHidden, line.addHidden])).toEqual([[false, true, true], [true, false, true], [true, true, false]]);
        expect(lines[0]?.title).toBe('When pressed');
        expect(lines[1]).toMatchObject({ aValue: 'about', removeTitle: 'Remove action 1 of When pressed', upHidden: true });
        expect(lines[1]?.aOptions['about']).toEqual({ _label: 'Go to About' });
        expect(lines[2]?.addOptions).toMatchObject({ [UNSET]: { _label: 'Add…' }, navigate: {}, undo: {}, redo: {}, save: {} });
    });
});

describe('eventsWrite', () => {
    it('should keep a Go to a screen being made, then write it once its screen is chosen', () => {
        // Arrange
        const info = node();
        const started = eventsWrite(info, scope(), { add: 'press', kind: 'navigate' }, null) as SectionWrite;

        // Act
        const view = eventsView(info, scope(), started.held, WORDS);
        const written = eventsWrite(info, scope(), { pick: 'A', event: 'press', n: 0, value: 'about' }, started.held) as SectionWrite;

        // Assert
        expect(started.operations).toEqual([]);
        expect((started.held as EventsHeld).draft).toMatchObject({ event: 'press', kind: 'navigate', n: 0 });
        expect(Object.values(view.lines)[1]).toMatchObject({ aValue: UNSET, aHidden: false, removeHidden: false });
        expect(written).toMatchObject({ what: 'actNavigate', operations: [{ op: 'merge', path: PATH, value: { on: { press: { command: 'navigate', target: 'about' } } } }], back: [{ op: 'remove', path: `${PATH}.on` }] });
    });

    it('should let go of an action being made once the event has another action', () => {
        // Arrange
        const held = { path: PATH, opened: [], draft: { event: 'press', kind: 'navigate', n: 0 }, saving: null, removing: null };

        // Act
        const view = eventsView(node({ press: { command: 'undo' } }), scope(), held, WORDS);

        // Assert
        expect(Object.values(view.lines).filter((line) => !line.aHidden)).toEqual([]);
    });

    it('should write Undo at once, move an action up and remove one', () => {
        // Arrange
        const info = node({ press: [{ command: 'undo' }, { command: 'redo' }] });

        // Act
        const added = eventsWrite(info, scope(), { add: 'press', kind: 'undo' }, null) as SectionWrite;
        const up = eventsWrite(info, scope(), { up: true, event: 'press', n: 1 }, null) as SectionWrite;
        const removed = eventsWrite(info, scope(), { remove: true, event: 'press', n: 0 }, null) as SectionWrite;

        // Assert
        expect(added.operations).toEqual([{ op: 'set', path: `${PATH}.on.press`, value: [{ command: 'undo' }, { command: 'redo' }, { command: 'undo' }] }]);
        expect(up.operations).toEqual([{ op: 'set', path: `${PATH}.on.press`, value: [{ command: 'redo' }, { command: 'undo' }] }]);
        expect(removed).toMatchObject({ what: 'actRemove', operations: [{ op: 'set', path: `${PATH}.on.press`, value: { command: 'redo' } }] });
    });

    it('should ask before removing a unit, then remove it with the rules on its results', () => {
        // Arrange
        const units = [{ unit: 'rules.goPressed', trigger: '#go.pressed', save: null, results: ['rules.goDone'] }];
        const asked = eventsWrite(node(), scope({ units }), { removeUnits: 'rules.goPressed' }, null) as SectionWrite;

        // Act
        const view = eventsView(node(), scope({ units }), asked.held, WORDS);
        const removed = eventsWrite(node(), scope({ units }), { removeUnits: 'rules.goPressed', sure: true }, asked.held) as SectionWrite;

        // Assert
        expect(Object.values(view.lines).find((line) => !line.confirmHidden)?.confirm).toBe('Remove goPressed, goDone?');
        expect(removed.units).toEqual([{ unit: 'rules.goPressed', remove: true }, { unit: 'rules.goDone', remove: true }]);
        expect((removed.held as EventsHeld).removing).toBeNull();
    });

    it('should write nothing for a choice drawn again', () => {
        // Arrange
        const info = node({ press: { command: 'navigate', target: 'about' } });

        // Act
        const same = eventsWrite(info, scope(), { pick: 'A', event: 'press', n: 0, value: 'about' }, null);
        const unset = eventsWrite(info, scope(), { add: 'press', kind: UNSET }, null);

        // Assert
        expect(same).toBeNull();
        expect(unset).toBeNull();
    });
});
