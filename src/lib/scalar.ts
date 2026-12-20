// The Scalar API reference script, embedded in the Worker. It is built into
// build/ by scripts/build-specs.mjs and imported here as text. It is not in assets/.
import scalarBundle from "../../build/scalar-standalone.js"

export const SCALAR_JS: string = scalarBundle
