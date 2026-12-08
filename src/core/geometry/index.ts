export { MAX_FLATTEN_SEGMENTS, flattenPath, formatPathData, formatPathNumber, parseNumberList, parsePathData, pathBounds, transformPath } from './pathData.js';
export type { FlatSubpath, PathBounds, PathCommand, PathCommandType, PathDataResult, PathPoint } from './pathData.js';
export { IDENTITY_MATRIX, applyMatrix, isIdentityMatrix, multiplyMatrix } from './matrix.js';
export type { Matrix } from './matrix.js';
export { DEFAULT_MIRROR_WELD, MIRROR_AXES, mirror } from './mirror.js';
export type { CustomGeometry, MeshPoint, MeshUv, MirrorAxis } from './mirror.js';
export { SCULPT_BRUSHES, sculptDab, vertexNormals } from './sculpt.js';
export type { SculptBrush, SculptDab } from './sculpt.js';
