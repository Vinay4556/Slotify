import path from 'node:path';
import { backupData } from '../src/index.js';

const data = path.resolve(process.cwd(), 'data');
const dest = await backupData(data, path.resolve(process.cwd(), 'backups'));
console.log(`Backup written to ${dest}`);
