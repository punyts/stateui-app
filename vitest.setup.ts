// The logic validator and the browser logic install themselves when their modules load (the package barrels import
// them); tests import modules one by one, so they load here
import './src/core/logic/index.js';
import './src/dom/mount/logic.js';
