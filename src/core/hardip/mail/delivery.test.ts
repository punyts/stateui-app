import { describe, expect, it } from 'vitest';
import { isMailAddress, normalMailAddress } from './address.js';
import { mailMessageProblem, memoryDelivery } from './delivery.js';
import type { MailMessage } from './delivery.js';

const MESSAGE: MailMessage = { from: 'noreply@example.com', to: ['ana@example.com'], subject: 'Hello', text: 'Hi' };

describe('mail addresses', () => {
    it('should accept one plain address and refuse a list or a named one', () => {
        // Arrange
        const values = ['ana@example.com', 'ana@example.com, bo@example.com', 'Ana <ana@example.com>', 'ana', 42];

        // Act
        const checked = values.map(isMailAddress);

        // Assert
        expect(checked).toEqual([true, false, false, false, false]);
    });

    it('should normalize an address to lower case without spaces', () => {
        // Arrange
        const value = '  Ana@Example.COM ';

        // Act
        const normal = normalMailAddress(value);

        // Assert
        expect(normal).toBe('ana@example.com');
    });
});

describe('mailMessageProblem', () => {
    it('should pass a message with one sender, a recipient, a one-line subject and a text', () => {
        // Arrange
        const message = MESSAGE;

        // Act
        const problem = mailMessageProblem(message);

        // Assert
        expect(problem).toBeUndefined();
    });

    it('should refuse a subject of two lines and a bad recipient without naming the value', () => {
        // Arrange
        const twoLines = { ...MESSAGE, subject: 'Hello\nBcc: x@example.com' };
        const badTo = { ...MESSAGE, to: ['not-an-address'] };

        // Act
        const problems = [mailMessageProblem(twoLines), mailMessageProblem(badTo)];

        // Assert
        expect(problems.map((problem) => problem?.code)).toEqual(['SUI-LOGIC-MAIL-SEND', 'SUI-LOGIC-MAIL-SEND']);
        expect(problems[1]?.reason).not.toContain('not-an-address');
    });

    it('should keep what a memory delivery is given', async () => {
        // Arrange
        const delivery = memoryDelivery();

        // Act
        await delivery.send(MESSAGE);

        // Assert
        expect(delivery.sent).toEqual([MESSAGE]);
    });
});
