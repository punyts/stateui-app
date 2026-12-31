import { describe, expect, it } from 'vitest';
import { pageSize, readRenderRequest } from './page.js';

describe('readRenderRequest', () => {
    it('should read a node under a screen with the defaults', () => {
        // Arrange
        const request = { node: '$.screens.report.root.children.doc' };

        // Act
        const read = readRenderRequest(request);

        // Assert
        expect(read).toEqual({ request: { node: '$.screens.report.root.children.doc', screen: 'report', paper: 'letter', landscape: false, name: 'document.pdf' } });
    });

    it('should add .pdf to a name and turn landscape on', () => {
        // Arrange
        const request = { node: '$.screens.report.root', name: 'Invoice 7', paper: 'a4', orientation: 'landscape' };

        // Act
        const read = readRenderRequest(request);

        // Assert
        expect(read).toMatchObject({ request: { name: 'Invoice 7.pdf', paper: 'a4', landscape: true } });
    });

    it('should refuse a path outside a screen, an unknown paper and a bad name', () => {
        // Arrange
        const requests = [{ node: '$.data.x' }, { node: '$.screens.a.root', paper: 'a3' }, { node: '$.screens.a.root', name: '../x/y' }];

        // Act
        const reads = requests.map(readRenderRequest);

        // Assert
        expect(reads.every((read) => 'reason' in read)).toBe(true);
    });
});

describe('pageSize', () => {
    it('should turn a paper for landscape', () => {
        // Arrange
        const paper = 'letter';

        // Act
        const size = pageSize(paper, true);

        // Assert
        expect(size).toEqual({ width: 792, height: 612 });
    });
});
