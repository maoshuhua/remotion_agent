import { writeFile } from 'node:fs/promises';
import { workspacePath } from '../workspace/workspace-files.js';

// A manifest per immutable sheet avoids read/modify/write races between parallel tools.
// Its path also works with the normal workspace read tool after a session restart.
export async function indexSheet(root, query, { results, sheet }, signal) {
  const path = sheet.path.replace(/\.jpg$/, '.json');
  const refs = results.map(({ url, ...item }) => ({ ...item, id: sheet.path.split('/').at(-1).slice(0, -4) + '#' + item.ref }));
  const manifest = { query, sheet: sheet.path, refs };
  await writeFile(await workspacePath(root, path), JSON.stringify(manifest), { flag: 'wx', signal });
  return { results: refs, sheet, index: path };
}
