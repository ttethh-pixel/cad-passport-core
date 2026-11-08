import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const inventoryFile=fileURLToPath(new URL('./inventory.jsonl',import.meta.url));
let cached;
export async function searchInventory({query='',category,limit=20}={}) {
  if(!cached)cached=(await readFile(inventoryFile,'utf8')).split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  const terms=String(query).toLocaleLowerCase('ru').split(/\s+/).filter(Boolean);
  const results=cached.filter(r=>(!category||r.category===category)&&terms.every(t=>JSON.stringify(r).toLocaleLowerCase('ru').includes(t)));
  return {status:'succeeded',total:results.length,results:results.slice(0,Math.max(1,Math.min(100,Number(limit)||20))),note:'Записи документации и исходных рецептов не являются готовыми исполняемыми операциями.'};
}
