import { anchorsProblem, MAX_ANCHORS } from './anchors.js';

describe('group anchors', () => {
    it('should accept named [x, y] and [x, y, angle] points and an empty map', () => {
        // Arrange
        const anchors = { n: [0, -30], e: [60, 0], inLeft: [-60, 10.5], corner: [30, 30, 45] };

        // Act
        const problems = [anchorsProblem(anchors), anchorsProblem({})];

        // Assert
        expect(problems).toEqual([undefined, undefined]);
    });

    it('should refuse what is not a map of names to two or three finite numbers', () => {
        // Arrange
        const many = Object.fromEntries(Array.from({ length: MAX_ANCHORS + 1 }, (_, index) => [`a${index}`, [0, 0]]));
        const values: unknown[] = [[], null, { '1': [0, 0] }, { n_1: [0, 0] }, { n: [0] }, { n: [0, 0, 0, 0] }, { n: [0, Number.NaN] }, { n: ['0', 1] }, { n: [0, 20000] }, many];

        // Act
        const problems = values.map((value) => anchorsProblem(value));

        // Assert
        expect(problems.every((problem) => typeof problem === 'string')).toBe(true);
    });
});
