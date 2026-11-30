// Normalización y validación por colección. Si algo no cumple, se lanza httpError(400/409).
import { getDb } from './db.js';
import { httpError } from './http.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isCoord = (c) => Array.isArray(c) && c.length >= 2 && isNum(c[0]) && isNum(c[1]);

// Mantiene `ubicacion` (GeoJSON, [lng, lat]) sincronizada con lat/lng.
function syncPoint(d) {
  if (isNum(d.lat) && isNum(d.lng)) d.ubicacion = { type: 'Point', coordinates: [d.lng, d.lat] };
  return d;
}

function checkLatLng(d) {
  if (typeof d.nombre !== 'string' || !d.nombre.trim()) throw httpError(400, 'Falta "nombre".');
  if (!isNum(d.lat) || d.lat < -90 || d.lat > 90) throw httpError(400, '"lat" debe ser un número entre -90 y 90.');
  if (!isNum(d.lng) || d.lng < -180 || d.lng > 180) throw httpError(400, '"lng" debe ser un número entre -180 y 180.');
}

export const waypoints = {
  normalize: syncPoint,
  validate: async (d) => {
    checkLatLng(d);
    if (d.altMode !== undefined && !['agl', 'msl'].includes(d.altMode)) throw httpError(400, '"altMode" debe ser "agl" o "msl".');
    if (d.altFt !== undefined && !isNum(d.altFt)) throw httpError(400, '"altFt" debe ser un número (pies).');
  },
  // No se borra un waypoint que alguna ruta usa.
  beforeDelete: async (id) => {
    const n = await getDb().collection('rutas').countDocuments({ $or: [{ origen: id }, { destino: id }, { 'waypoints.waypoint_id': id }] });
    if (n) throw httpError(409, `El waypoint ${id} lo usa ${n} ruta(s); cámbialas o bórralas primero.`);
  },
};

export const marcadores = { normalize: syncPoint, validate: async (d) => checkLatLng(d) };

export const geocercas = {
  validate: async (d) => {
    if (typeof d.nombre !== 'string' || !d.nombre.trim()) throw httpError(400, 'Falta "nombre".');
    if (d.forma === 'circulo') {
      if (d.centro?.type !== 'Point' || !isCoord(d.centro.coordinates)) throw httpError(400, '"centro" debe ser un Point GeoJSON [lng, lat].');
      if (!isNum(d.radio_m) || d.radio_m <= 0) throw httpError(400, '"radio_m" debe ser un número mayor a 0 (metros).');
    } else if (d.forma === 'poligono') {
      const ring = d.area?.coordinates?.[0];
      if (d.area?.type !== 'Polygon' || !Array.isArray(ring) || ring.length < 4 || !ring.every(isCoord)) throw httpError(400, '"area" debe ser un Polygon GeoJSON con anillo de 4+ puntos.');
    } else {
      throw httpError(400, '"forma" debe ser "circulo" o "poligono".');
    }
  },
};

// Una ruta de la base solo guarda origen y destino (_id de waypoints); los puntos intermedios los calcula el motor de Python.
// Una ruta dibujada a mano en el mapa (fuente: "manual") además trae su lista ordenada de waypoints:
//   waypoints: [{ position: 1, waypoint_id }, ...]   y origen/destino = primero/último de la lista.
export const rutas = {
  normalize: (d) => {
    if (Array.isArray(d.waypoints) && d.waypoints.length) {
      d.waypoints = [...d.waypoints].sort((a, b) => a.position - b.position);
      d.origen = d.waypoints[0].waypoint_id;
      d.destino = d.waypoints[d.waypoints.length - 1].waypoint_id;
    }
    return d;
  },
  validate: async (d) => {
    if (typeof d.nombre !== 'string' || !d.nombre.trim()) throw httpError(400, 'Falta "nombre".');
    for (const campo of ['origen', 'destino']) {
      if (typeof d[campo] !== 'string' || !d[campo].trim()) throw httpError(400, `Falta "${campo}" (el _id de un waypoint, p. ej. WPT-VOR-MEX).`);
    }
    let ids;
    if (Array.isArray(d.waypoints)) { // ruta manual: se valida toda la lista
      if (d.waypoints.length < 2) throw httpError(400, 'Una ruta necesita al menos 2 waypoints.');
      if (!d.waypoints.every((w) => typeof w.waypoint_id === 'string' && isNum(w.position))) throw httpError(400, 'Cada waypoint requiere { position, waypoint_id }.');
      ids = [...new Set(d.waypoints.map((w) => w.waypoint_id))];
    } else { // ruta de la base: origen y destino distintos
      if (d.origen === d.destino) throw httpError(400, '"origen" y "destino" deben ser distintos.');
      ids = [d.origen, d.destino];
    }
    const found = await getDb().collection('waypoints').countDocuments({ _id: { $in: ids } });
    if (found !== ids.length) throw httpError(400, 'Algún waypoint de la ruta no existe en la colección waypoints.');
  },
};
