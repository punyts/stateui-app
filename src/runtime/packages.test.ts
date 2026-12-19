import { functionComponents } from './packages.js';

describe('functionComponents', () => {
    it("should name each component whose function a document's logic runs, at any depth", () => {
        // Arrange
        const logic = {
            'computes.view': { run: '$.components.embeddedApp.functions.themeView', inputs: { read: '$.data.theme.read.value' } },
            'effects.save': { request: '$.data.save.request', run: '$.components.richText.functions.save' },
            'rules.other': { when: { path: '$.data.components.x' }, do: [{ command: 'set', target: '$.data.y', value: '$.functions.text.upper' }] }
        };

        // Act
        const names = functionComponents(logic);

        // Assert
        expect([...names]).toEqual(['embeddedApp', 'richText']);
    });
});
