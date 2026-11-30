/**
 * Completa los waypoints "WPT-SIM-..." que las rutas referencian pero que NO existen en waypoints.json.
 *
 * Cómo lo hace: en cada ruta, los waypoints faltantes forman tramos entre dos waypoints reales (A y B).
 * Se colocan repartidos a distancias iguales sobre el arco de círculo máximo A->B, con altFt = altFt_planeada de la ruta.
 * IMPORTANTE: son posiciones APROXIMADAS (interpoladas), no coordenadas oficiales. Quedan marcados con audit.simulated = true.
 *
 * Uso:  node scripts/fill-sim-waypoints.js ./data --out ./data-fixed
 *   ./data       carpeta con aero_gis.waypoints.json y aero_gis.rutas.json (originales, no se modifican)
 *   --out <dir>  dónde escribir aero_gis.waypoints.json completo (por defecto ./data-fixed)
 * Luego:  npm run import -- ./data-fixed     (hace upsert por _id: no duplica nada)
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const dir = process.argv[2];
const outIdx = process.argv.indexOf('--out');
const outDir = outIdx > -1 ? process.argv[outIdx + 1] : './data-fixed';
if (!dir) { console.error('Uso: node scripts/fill-sim-waypoints.js ./data --out ./data-fixed'); process.exit(1); }

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const round4 = (v) => +v.toFixed(4);

// Distancia haversine en km entre [lat,lng].
function km(a, b) {
  const s = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(s)));
}

// Punto a la fracción f (0..1) del arco de círculo máximo entre a y b ([lat,lng]).
function interpolate(a, b, f) {
  const [p1, l1, p2, l2] = [rad(a[0]), rad(a[1]), rad(b[0]), rad(b[1])];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2));
  if (d === 0) return a;
  const A = Math.sin((1 - f) * d) / Math.sin(d);
  const B = Math.sin(f * d) / Math.sin(d);
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
  const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
  const z = A * Math.sin(p1) + B * Math.sin(p2);
  return [deg(Math.atan2(z, Math.hypot(x, y))), deg(Math.atan2(y, x))];
}

const read = async (name) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));
const waypoints = await read('aero_gis.waypoints.json');
const rutas = await read('aero_gis.rutas.json');
const byId = new Map(waypoints.map((w) => [w._id, w]));
const created = [];
const problems = [];

for (const ruta of rutas) {
  const seq = [...ruta.waypoints].sort((a, b) => a.position - b.position);
  let i = 0;
  while (i < seq.length) {
    if (byId.has(seq[i].waypoint_id)) { i++; continue; }
    // tramo de faltantes seq[i..j]
    let j = i;
    while (j + 1 < seq.length && !byId.has(seq[j + 1].waypoint_id)) j++;
    const prev = seq[i - 1] && byId.get(seq[i - 1].waypoint_id);
    const next = seq[j + 1] && byId.get(seq[j + 1].waypoint_id);
    if (!prev || !next) { problems.push(`${ruta._id}: tramo sin waypoint real en un extremo (posiciones ${seq[i].position}-${seq[j].position}); no se generó.`); i = j + 1; continue; }
    const n = j - i + 1;
    for (let k = 0; k < n; k++) {
      const item = seq[i + k];
      const [lat, lng] = interpolate([prev.lat, prev.lng], [next.lat, next.lng], (k + 1) / (n + 1)).map(round4);
      const doc = {
        _id: item.waypoint_id,
        nombre: item.waypoint_id.replace(/^WPT-/, ''),
        ubicacion: { type: 'Point', coordinates: [lng, lat] },
        lat, lng,
        altMode: 'msl',
        altFt: item.altFt_planeada,
        audit: { created_by: 'script-fill-sim-waypoints', simulated: true, note: 'Posición interpolada entre waypoints vecinos de la ruta; confirmar con el responsable de la base.' },
      };
      byId.set(doc._id, doc);
      created.push(doc);
    }
    i = j + 1;
  }
}

// Verificación: distancia de cada ruta con todos sus waypoints vs. distancia_km guardada.
console.log(`Waypoints generados: ${created.length} (originales: ${waypoints.length}, total: ${waypoints.length + created.length})`);
let off = 0;
for (const ruta of rutas) {
  const pts = [...ruta.waypoints].sort((a, b) => a.position - b.position).map((p) => byId.get(p.waypoint_id)).filter(Boolean).map((w) => [w.lat, w.lng]);
  let d = 0;
  for (let k = 1; k < pts.length; k++) d += km(pts[k - 1], pts[k]);
  const diff = ((d - ruta.distancia_km) / ruta.distancia_km) * 100;
  if (Math.abs(diff) > 5) { off++; console.log(`  Revisar ${ruta._id}: calculada ${d.toFixed(0)} km vs guardada ${ruta.distancia_km} km (${diff.toFixed(1)}%)`); }
}
console.log(off ? `${off} ruta(s) con diferencia > 5%.` : 'Todas las rutas coinciden con su distancia_km (±5%).');
problems.forEach((p) => console.warn('AVISO:', p));

await mkdir(outDir, { recursive: true });
await writeFile(path.join(outDir, 'aero_gis.waypoints.json'), JSON.stringify([...waypoints, ...created], null, 2) + '\n');
console.log(`Escrito: ${path.join(outDir, 'aero_gis.waypoints.json')}`);
