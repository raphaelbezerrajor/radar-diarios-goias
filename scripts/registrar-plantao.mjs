import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { recordIssue } from './plantao.mjs';
const input = process.argv[2];
if (!input) throw Error('Informe o JSON da edição de plantão.');
const issue = JSON.parse((await fs.readFile(input,'utf8')).replace(/^\uFEFF/,''));
const root = process.env.PAUTEIRO_PRIVATE_DIR || fileURLToPath(new URL('../../../private/editorial/',import.meta.url));
console.log(await recordIssue(root,issue));
