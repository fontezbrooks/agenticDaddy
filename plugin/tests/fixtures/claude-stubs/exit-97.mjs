#!/usr/bin/env node
// Stands in for `claude` in every test that names no stub of its own (helpers.mjs sets
// AGENTICDADDY_CLAUDE to this file). It makes no call and exits 97, a code the real program
// does not use, so a test that reaches it by mistake says so in learn.log.
process.exit(97);
