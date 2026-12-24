import { listenForKeys } from './keys.js';

/** A press of `key` made on `target`, bubbling and composed as the browser's is */
function press(target: Element, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
}

describe('listenForKeys in Chromium', () => {
    it('should pass a press made in an app inside another on to the outer app when the inner app runs no binding for it', () => {
        // Arrange
        const outer = document.body.appendChild(document.createElement('div'));
        const inner = outer.appendChild(document.createElement('div'));
        const ran: string[] = [];
        const stopOuter = listenForKeys(outer, { run: (events) => { ran.push(`outer ${events.join(' ')}`); return true; } }, false);
        const stopInner = listenForKeys(inner, { run: (events) => { ran.push(`inner ${events.join(' ')}`); return events.includes('key.escape'); } }, false);

        // Act
        const passed = press(inner, 'v');
        const kept = press(inner, 'Escape');

        // Assert
        expect(ran).toEqual(['inner key.v', 'outer key.v', 'inner key.escape']);
        expect(passed.defaultPrevented).toBe(true);
        expect(kept.defaultPrevented).toBe(true);
        stopOuter();
        stopInner();
        outer.remove();
    });
});
