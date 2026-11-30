/**
 * Importa los JSON exportados de MongoDB a tu base local.
 * Uso:  npm run import -- ./data           (carpeta con los aero_gis.*.json)
 *       npm run import -- ./data --drop    (vacía cada colección antes de importar)
 * El nombre de la colección se toma del final del archivo; así "aero_gis.´geocercas.json" -> "geocercas".
 */
import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { connectDb, closeDb } from '../src/db.js';

const dir = process.argv[2];
const drop = process.argv.includes('--drop');
if (!dir) { console.error('Indica la carpeta: npm run import -- ./data'); process.exit(1); }

const db = await connectDb();
for (const file of (await readdir(dir)).filter((f) => f.endsWith('.json'))) {
  const name = file.replace(/\.json$/, '').match(/([a-z]+)$/)?.[1];
  if (!name) { console.warn(`Omitido (nombre raro): ${file}`); continue; }
  const docs = JSON.parse(await readFile(path.join(dir, file), 'utf8'));
  const col = db.collection(name);
  if (drop) await col.deleteMany({});
  // upsert por _id: se puede correr varias veces sin duplicar
  await col.bulkWrite(docs.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })));
  console.log(`${name}: ${docs.length} documentos`);
}
// índices geoespaciales (opcionales, útiles para consultas por cercanía)
await db.collection('waypoints').createIndex({ ubicacion: '2dsphere' });
await db.collection('marcadores').createIndex({ ubicacion: '2dsphere' });
await db.collection('geocercas').createIndex({ area: '2dsphere' });
await closeDb();
console.log('Listo.');
