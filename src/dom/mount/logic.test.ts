import { SYNC_ORIGIN as STATE_SYNC_ORIGIN } from '@punyts/state-sync';
import { SYNC_ORIGIN } from './logic.js';

describe('the browser logic', () => {
    it('should skip and look up sync writes by the origin state-sync gives them', () => {
        // Arrange
        const expected = STATE_SYNC_ORIGIN;

        // Act
        const actual = SYNC_ORIGIN;

        // Assert
        expect(actual).toBe(expected);
    });
});
