#!/usr/bin/env node
// Updates lib/aplcart.tsv, the table that the APLcart palette shows until it has the current one.
const fs = require('node:fs');
const path = require('node:path');
const { SOURCE, parse } = require('../src/aplcart_core');

const file = path.join(__dirname, '../lib/aplcart.tsv');
const count = (text) => (parse(text) || []).length;

(async () => {
  const response = await fetch(SOURCE);
  if (!response.ok) throw new Error(`${SOURCE}: ${response.status} ${response.statusText}`);
  const text = await response.text();
  if (!count(text)) throw new Error(`${SOURCE} does not have the columns that src/aplcart_core.js expects`);
  const before = fs.existsSync(file) ? count(fs.readFileSync(file, 'utf8')) : 0;
  fs.writeFileSync(file, text);
  console.log(`lib/aplcart.tsv: ${count(text)} entries (${before} before)`);
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
