// The computer-side half of printing (every printer family, the plate check, the
// slicer, the command line) lives with Concord Local. Run it with the server's
// suite, so a change on either side that breaks printing is seen.
import "../../tools/concord-local/tests/printers.test.mjs";
