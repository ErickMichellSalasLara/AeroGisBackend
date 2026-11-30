/**
 * Análisis espacial de una ruta contra las geocercas (función pura: no toca la BD ni Express).
 * Entrada : FeatureCollection del frontend (LineString kind:"route" + Points kind:"waypoint"), coordenadas [lng, lat].
 * Salida  : FeatureCollection con un Feature "analyzed_route" (distancia, tiempo estimado y geocercas cruzadas).
 * Limitación: es análisis en PLANTA (2D); todavía no compara la altitud de la ruta con la de la geocerca.
 */
import { circle } from '@turf/circle';
import { length } from '@turf/length';
import { lineString } from '@turf/helpers';
import { booleanIntersects } from '@turf/boolean-intersects';
import { httpError } from './http.js';

const DEFAULT_SPEED_KT = 450;

// Convierte un documento de la colección `geocercas` en un Feature GeoJSON.
function geofenceFeature(g) {
  if (g.forma === 'circulo') return circle(g.centro.coordinates, g.radio_m / 1000, { steps: 64, units: 'kilometers' });
  return { type: 'Feature', properties: {}, geometry: g.area };
}

export function analyzeRoute(payload, geofences) {
  const line = payload?.features?.find((f) => f?.properties?.kind === 'route' && f.geometry?.type === 'LineString');
  if (!line || line.geometry.coordinates.length < 2) throw httpError(400, 'Se requiere un Feature LineString con kind:"route" y 2+ puntos.');

  const route = lineString(line.geometry.coordinates);
  const km = length(route, { units: 'kilometers' });
  const speedKt = Number(line.properties.speedKt) > 0 ? Number(line.properties.speedKt) : DEFAULT_SPEED_KT;

  // booleanIntersects detecta también cruces ENTRE dos waypoints (no solo vértices dentro).
  const conflicts = geofences
    .filter((g) => booleanIntersects(route, geofenceFeature(g)))
    .map((g) => ({ id: g._id, nombre: g.nombre, descripcion: g.descripcion ?? '' }));

  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: line.geometry,
      properties: {
        kind: 'analyzed_route',
        name: line.properties.name ?? null,
        distanceKm: +km.toFixed(2),
        speedKt,
        estimatedMinutes: Math.round((km / (speedKt * 1.852)) * 60),
        hasConflicts: conflicts.length > 0,
        conflicts,
      },
    }],
  };
}
