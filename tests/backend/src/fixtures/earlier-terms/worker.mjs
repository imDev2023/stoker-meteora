// The API Worker as an earlier version of the code was (./terms). The order matters: the shape is set before any module
// that reads it has loaded, the fee next, and then the Worker itself.
import "./shape";
import "./fee";

export { default } from "../../../../../apps/api/src/index";
