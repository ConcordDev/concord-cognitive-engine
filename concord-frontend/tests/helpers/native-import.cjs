// Node's own import(), out of reach of the test runner's rewriting, for server
// files that wait at their top level (require() cannot load those).
module.exports = (file) => import(file);
