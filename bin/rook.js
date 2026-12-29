#!/usr/bin/env node
import { main } from '../src/cli.js';

main()
  .then((code) => {
    process.exitCode = Number.isInteger(code) ? code : 0;
  })
  .catch((error) => {
    const message = error?.message || String(error);
    process.stderr.write(`Rook: ${message}\n`);
    process.exitCode = 1;
  });
