/**
 * Creates empty virtual-database files in ./data (or the path given as the first argument).
 * Never overwrites existing data. Seeds no academic records.
 */
import path from 'node:path';
import { JsonStore } from '../src/index.js';

const target = path.resolve(process.argv[2] ?? path.join(process.cwd(), 'data'));
const store = new JsonStore(target);
await store.ensureTables();
console.log(`Virtual database ready at ${target} (empty tables; no records seeded).`);
