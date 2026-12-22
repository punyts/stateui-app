export { buildDefaults } from './defaults.js';
export { LINKED, conditionHolds, filled, propertyApplies, readConditions, waitsFor } from './condition.js';
export type { PropertyCondition } from './condition.js';
export { parseShape } from './parse.js';
export type { ParseShapeOptions, ShapeResult } from './parse.js';
export { SHAPE_PARTIAL_KEYS, SHAPE_PARTIAL_NAME, applyShapeIncludes } from './includes.js';
export type { ShapePartials } from './includes.js';
export { PROPERTY_KEYS, SHAPE_KEYS, categoryError, packageError, purposesError } from './table.js';
export { RUNTIME_PACKAGES, isRuntimePackageName } from './categories.js';
export type { RuntimePackageName } from './categories.js';
export { COMPONENT_CATEGORIES, MAX_PURPOSES, MAX_PURPOSE_LENGTH, MIN_PURPOSES, checkPurposes, isComponentCategory, normalizePurpose } from './categories.js';
export type { ComponentCategory } from './categories.js';
export type { KeyRule, RuleContext } from './table.js';
export {
    COMMAND_NEEDS,
    PAYLOAD_KINDS,
    MAX_COLOR_LENGTH,
    MAX_EDIT_FACES,
    MAX_EDIT_VERTICES,
    MAX_FACE_SIDES,
    MAX_PATH_COMMANDS,
    MAX_PATH_DATA_LENGTH,
    MAX_PATTERN_INPUT,
    MAX_PATTERN_LENGTH,
    MAX_POINTS,
    MAX_SKIN_BONES,
    MAX_SUMMARY_LENGTH,
    OBJECT_FIELD_TYPES,
    PROPERTY_TYPES
} from './types.js';
export type {
    Bounds,
    CommandNeed,
    PayloadKind,
    FieldValidators,
    MediaOptions,
    ObjectField,
    ObjectFieldType,
    PropertyShape,
    PropertyType,
    RequiredWhen,
    Shape,
    ValidatorOptions
} from './types.js';
export { isSafeUrl } from './url.js';
export { BONE_NAME, VALIDATORS, colorForm, isPolyMesh, isPose, isSkin } from './validators.js';
export { MAX_BRANCH_POINTS, MAX_UNBOUNDED_QUANTIFIERS, compileSafePattern, isSafePattern } from './safePattern.js';
export type { ColorForm } from './validators.js';
export { validateNode } from './validate.js';
export type { ValidateContext } from './validate.js';
export { reflectedProperties } from './reflect.js';
export { describeProperty, fitsProperty, typesOf } from './fit.js';
export { nodeChildren } from './children.js';
export type { NodeChild } from './children.js';
export { collectComponentTokens } from './componentTokens.js';
export type { CollectedTokens, ShapeSource } from './componentTokens.js';
