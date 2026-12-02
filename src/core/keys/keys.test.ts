import { describe, expect, it } from 'vitest';
import { ariaShortcut, chordLabel, chordOfEvent, chordProblem, chordsOf, firesWhileTyping, isApplePlatform, isKeyEvent, keyBindings, parseChord } from './keys.js';
import type { KeyPress } from './keys.js';

const press = (key: string, held: Partial<Omit<KeyPress, 'key'>> = {}): KeyPress => ({ key, ctrl: false, meta: false, alt: false, shift: false, ...held });

describe('key chords', () => {
    it('should read a chord of modifiers in order and a key', () => {
        // Arrange
        const text = 'mod+shift+z';

        // Act
        const chord = parseChord(text);

        // Assert
        expect(chord).toEqual({ modifiers: ['mod', 'shift'], key: 'z' });
    });

    it('should refuse unknown keys, modifiers out of order, shift on a character and plain tab', () => {
        // Arrange
        const texts = ['mod+pluss', 'shift+mod+z', 'hyper+a', 'shift+plus', 'mod+ctrl+a', 'tab', 'shift+tab', 'shift+1', ''];

        // Act
        const problems = texts.map(chordProblem);

        // Assert
        expect(problems.every((problem) => typeof problem === 'string')).toBe(true);
        expect(chordProblem('ctrl+tab')).toBeUndefined();
    });

    it('should name key events only with a valid chord', () => {
        // Arrange
        const names = ['key.escape', 'key.mod+plus', 'key.Escape', 'press'];

        // Act
        const results = names.map(isKeyEvent);

        // Assert
        expect(results).toEqual([true, true, false, false]);
    });

    it('should match Ctrl as mod off Apple platforms and Cmd as mod on them', () => {
        // Arrange
        const ctrlZ = press('z', { ctrl: true });
        const cmdZ = press('z', { meta: true });

        // Act
        const windows = chordsOf(ctrlZ, false);
        const apple = chordsOf(cmdZ, true);
        const appleCtrl = chordsOf(ctrlZ, true);

        // Assert
        expect(windows).toEqual(['mod+z', 'ctrl+z']);
        expect(apple).toEqual(['mod+z', 'meta+z']);
        expect(appleCtrl).toEqual(['ctrl+z']);
    });

    it('should ignore Shift on a character key and keep it on a letter', () => {
        // Arrange
        const plus = press('+', { ctrl: true, shift: true });
        const letter = press('Z', { ctrl: true, shift: true });

        // Act
        const plusChords = chordsOf(plus, false);
        const letterChords = chordsOf(letter, false);

        // Assert
        expect(plusChords[0]).toBe('mod+plus');
        expect(letterChords[0]).toBe('mod+shift+z');
    });

    it('should read Ctrl+Shift+- as mod+underscore, apart from Ctrl+-', () => {
        // Arrange
        const shifted = press('_', { ctrl: true, shift: true });
        const plain = press('-', { ctrl: true });

        // Act
        const chords = [chordsOf(shifted, false)[0], chordsOf(plain, false)[0]];

        // Assert
        expect(chords).toEqual(['mod+underscore', 'mod+minus']);
        expect(chordProblem('mod+shift+underscore')).toBeDefined();
    });

    it('should read the letter from the code when Alt changed the character', () => {
        // Arrange
        const altN = press('˜', { alt: true, code: 'KeyN' });

        // Act
        const chords = chordsOf(altN, true);

        // Assert
        expect(chords).toEqual(['alt+n']);
    });

    it('should give no chord for a modifier pressed alone', () => {
        // Arrange
        const shift = press('Shift', { shift: true });

        // Act
        const chords = chordsOf(shift, false);

        // Assert
        expect(chords).toEqual([]);
    });

    it('should let only escape, function keys and held modifiers fire while typing, and never a field chord', () => {
        // Arrange
        const chords = ['escape', 'f2', 'mod+s', 'a', 'shift+a', 'mod+z', 'alt+left', 'mod+shift+plus'.replace('shift+', '')];

        // Act
        const fired = chords.map(firesWhileTyping);

        // Assert
        expect(fired).toEqual([true, true, true, false, false, false, false, true]);
    });

    it('should write a chord for assistive technology and for people on each platform', () => {
        // Arrange
        const chord = 'mod+shift+z';

        // Act
        const aria = ariaShortcut(chord, false);
        const ariaApple = ariaShortcut('mod+plus', true);
        const label = chordLabel(chord, false);
        const labelApple = chordLabel(chord, true);

        // Assert
        expect(aria).toBe('Control+Shift+Z');
        expect(ariaApple).toBe('Meta+Plus');
        expect(label).toBe('Ctrl+Shift+Z');
        expect(labelApple).toBe('⌘⇧Z');
    });

    it('should know an Apple platform by its name', () => {
        // Arrange
        const platforms = ['MacIntel', 'iPhone', 'Win32', 'Linux x86_64', undefined];

        // Act
        const apple = platforms.map(isApplePlatform);

        // Assert
        expect(apple).toEqual([true, true, false, false, false]);
    });
});

describe('key release bindings', () => {
    it('should read keyup events with the same chords as key events', () => {
        // Arrange
        const names = ['keyup.space', 'keyup.mod+shift+z', 'keyup.shift+plus', 'keyup.', 'keyups.space'];

        // Act
        const events = names.map(isKeyEvent);
        const chords = names.map(chordOfEvent);

        // Assert
        expect(events).toEqual([true, true, false, false, false]);
        expect(chords).toEqual(['space', 'mod+shift+z', undefined, undefined, undefined]);
    });

    it('should list a keyup binding with release beside the key binding of the same chord', () => {
        // Arrange
        const root = { component: 'panel', on: { 'key.space': [], 'keyup.space': [] }, children: { a: { component: 'button', on: { 'keyup.escape': [] } } } };

        // Act
        const bindings = keyBindings(root, '$.screens.home');

        // Assert
        expect(bindings).toEqual([
            { path: '$.screens.home', key: 'space' },
            { path: '$.screens.home', key: 'space', release: true },
            { path: '$.screens.home.children.a', key: 'escape', release: true }
        ]);
    });
});
