import main, { helper as help } from './lib.js';
import * as lib from './lib.js';
import './other.js';
import fs from 'node:fs';

function local() { return 1; }

export class Runner {
  start(value) {
    this.stop();
    help(1);
    lib.twice(2);
    main();
    local();
    value.format();
    fs.readFileSync('x');
    [1, 2].map((item) => item * 2);
    console.log('done');
    this.missing();
    callback();
  }
  stop() {}
}
