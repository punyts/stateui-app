import { LOGIC_FUNCTIONS } from './logic/values.js';
import { LOGIC_FUNCTION_NAMES } from './logicVocabulary.js';

describe('LOGIC_FUNCTION_NAMES', () => {
    it("should name every function the logic engine calls, and lookup", () => {
        // Arrange
        const engine = [...Object.keys(LOGIC_FUNCTIONS), 'lookup'].sort();

        // Act
        const named = [...LOGIC_FUNCTION_NAMES].sort();

        // Assert
        expect(named).toEqual(engine);
    });
});
