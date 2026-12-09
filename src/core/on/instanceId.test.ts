import { describe, expect, it } from 'vitest';
import { parseTarget, resolveTarget } from './index.js';
import type { Frame } from './index.js';
import { instanceId } from './resolveTarget.js';

describe('the id of a composed instance', () => {
    it('should be the last segment of a dotted part name', () => {
        // Act and Assert
        expect(instanceId('universal.composed.confirmDialog')).toBe('confirmDialog');
        expect(instanceId('confirmDialog')).toBe('confirmDialog');
    });

    it('should let #name find an instance of a library composed part', () => {
        // Arrange
        const parsed = parseTarget('#confirmDialog.open');
        const root: Frame = { path: '$.app', key: 'app', node: { component: 'panel' }, instances: [] };
        const dialog: Frame = { path: '$.app.children.ask', key: 'ask', node: { component: 'modal' }, instances: ['universal.composed.confirmDialog'] };

        // Act
        const target = parsed ? resolveTarget(parsed, [root, dialog], '$.app') : undefined;

        // Assert
        expect(target).toMatchObject({ kind: 'property', path: '$.app.children.ask', property: 'open' });
    });
});
