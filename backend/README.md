# AeroGIS Backend (local)

Express + MongoDB + Turf. Corre en `http://localhost:8000`.

## Requisitos
- Node.js 18+ (`node -v`)
- MongoDB Community Server corriendo en local (o MongoDB Compass / Docker: `docker run -d -p 27017:27017 mongo`)

## Puesta en marcha
```bash
npm install
cp .env.example .env            # en Windows: copy .env.example .env
mkdir data                      # copia aquí los aero_gis.*.json
npm run import -- ./data --drop # carga los datos (puedes repetirlo)
npm run dev                     # arranca con recarga automática
```
Prueba: abre http://localhost:8000/api/health

## Endpoints
| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/api/{coleccion}?limit=100&skip=0` | Lista paginada. Filtro opcional `?fuente=manual` (solo lo dibujado a mano en el mapa) |
| GET | `/api/{coleccion}/:id` | Uno |
| POST | `/api/{coleccion}` | Crear (genera `_id` si no lo mandas) |
| PUT | `/api/{coleccion}/:id` | Reemplazar completo |
| PATCH | `/api/{coleccion}/:id` | Actualizar campos enviados |
| DELETE | `/api/{coleccion}/:id` | Borrar |
| POST | `/api/routes/analyze` | Recibe GeoJSON de la ruta y devuelve distancia, tiempo y geocercas cruzadas |

Colecciones: `waypoints`, `rutas`, `geocercas`, `marcadores`, `aeronaves`, `vuelos`, `trayectorias`.

## Notas
- Coordenadas GeoJSON siempre `[lng, lat]`; alturas en pies; radios en metros.
- El análisis es en planta (2D): aún no compara altitud.
- Una ruta guarda solo `nombre`, `origen` y `destino` (`_id` de waypoints, p. ej. `WPT-VOR-MEX`); los puntos intermedios los calcula el motor de Python.
- Un waypoint que es origen o destino de una ruta no se puede borrar (409).
- `npm run fix:sim` (waypoints `WPT-SIM-…`) quedó **obsoleto** con el nuevo formato de rutas: no lo uses. Los waypoints simulados distorsionan el cálculo del motor porque este los toma como paradas posibles.

- Lo que dibuja el usuario en el mapa se guarda con `fuente: "manual"`. Una ruta manual trae `waypoints: [{position, waypoint_id}]` (la ruta completa); `origen`/`destino` son el primero y el último. El PHP no manda al motor de Python los waypoints/rutas manuales (variable `INCLUIR_MANUALES=1` para incluirlos); las geocercas manuales (`GEO-RES-…`) sí, como zonas No Volar.
