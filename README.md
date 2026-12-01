# AeroGIS — Backend

El backend de AeroGIS está formado por **tres servicios** que trabajan juntos y una **base de datos**. Este documento explica qué hace cada uno, cómo instalarlo, qué endpoints expone y cómo probarlo.

> Para levantar **todo el sistema** (incluido el frontend) paso a paso, ver [`../docs/GUIA_INSTALACION.md`](../docs/GUIA_INSTALACION.md).

## 1. Visión general

```
 Frontend (mapa, :3000)
     │
     ├── guardar / cargar datos ──►  API REST  (Node + Express, :8000) ──►  MongoDB (base aero_gis, :27017)
     │                                   ▲
     └── calcular una ruta ────────►  Puente PHP (:8080) ──── pide los datos ─┘
                                         │
                                         └── envía los datos ──►  Motor de rutas (Python + Flask, :5000)
```

| Servicio | Carpeta | Para qué sirve | Puerto |
|---|---|---|---|
| **API REST** | [`api-node/`](api-node) | Guarda, consulta, valida y borra los datos (waypoints, rutas, geocercas…). Analiza si una ruta cruza geocercas. | 8000 |
| **Puente PHP** | [`puente-php/`](puente-php) | Recibe del mapa el origen y el destino, obtiene los datos de la API, los entrega al motor y devuelve la respuesta. | 8080 |
| **Motor de rutas** | [`motor-python/`](motor-python) | Calcula la ruta más corta entre dos waypoints **evitando zonas restringidas** y detecta alertas de geocercas. | 5000 |
| **Base de datos** | MongoDB | Almacena todo en la base `aero_gis`. Datos de ejemplo en [`data/`](data). | 27017 |

**Por qué está dividido así:** cada pieza hace una sola cosa y se puede cambiar sin tocar las demás. El mapa nunca habla directamente con la base de datos ni con el motor.

## 2. Requisitos

| Herramienta | Versión | Verificar |
|---|---|---|
| Node.js | 18 o superior (probado con 22 y 24) | `node -v` |
| Python | 3.10 o superior | `python --version` (en Windows también `py --version`) |
| PHP | 8.0 o superior (probado con 8.3) | `php -v` |
| MongoDB Community Server | 6 o superior | `mongosh --version` o abrir MongoDB Compass |

La extensión `curl` de PHP **no es necesaria**: el puente usa funciones nativas si no está disponible.

## 3. Estructura de carpetas

```
backend/
├── api-node/             API REST (Express + MongoDB)
│   ├── src/              app.js · server.js · db.js · crud.js · validators.js · analysis.js · http.js
│   ├── scripts/import.js Importa los JSON de ../data a MongoDB
│   ├── package.json
│   └── .env.example      Configuración de ejemplo
├── puente-php/           conectar_python.php
├── motor-python/         motor_areo.py · requirements.txt
├── data/                 Datos de ejemplo (aero_gis.<colección>.json)
└── postman/              Colección de pruebas AeroGIS.postman_collection.json
```

## 4. Instalación y arranque

> **Orden:** MongoDB → API Node → motor Python → puente PHP. Cada servicio se ejecuta en **su propia terminal**.

### 4.1 MongoDB
Instala MongoDB Community Server y verifica que esté corriendo (en Windows se instala como servicio). Comprobación: abre MongoDB Compass y conéctate a `mongodb://127.0.0.1:27017`.

### 4.2 API Node (puerto 8000)
```bash
cd backend/api-node
npm install
cp .env.example .env              # opcional: solo si necesitas cambiar la configuración
npm run import -- ../data --drop  # carga los datos de ejemplo en MongoDB (se puede repetir)
npm run dev                       # arranca con recarga automática (o: npm start)
```
Comprobación: `http://localhost:8000/api/health` debe responder `{"ok": true, "db": "aero_gis", ...}`.

**Configuración (`.env`).** Todas las variables son opcionales:

| Variable | Valor por defecto | Descripción |
|---|---|---|
| `PORT` | `8000` | Puerto de la API |
| `MONGO_URI` | `mongodb://127.0.0.1:27017` | Dirección de MongoDB (usa `127.0.0.1`, no `localhost`, para evitar problemas de IPv6) |
| `DB_NAME` | `aero_gis` | Nombre de la base |
| `CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000,http://localhost:5500,http://127.0.0.1:5500` | Orígenes del frontend permitidos |

> `localhost` y `127.0.0.1` cuentan como orígenes **distintos** para CORS. Si el frontend se abre en otro puerto, agrégalo a `CORS_ORIGINS`.

### 4.3 Motor Python (puerto 5000)
```bash
cd backend/motor-python
python -m venv .venv                   # recomendado: entorno virtual
# Windows (Git Bash): source .venv/Scripts/activate      Linux/Mac: source .venv/bin/activate
pip install -r requirements.txt
python motor_areo.py                   # debe mostrar: Running on http://127.0.0.1:5000
```
En Windows, si `python` no responde, usa `py`.

### 4.4 Puente PHP (puerto 8080)
```bash
cd backend/puente-php
php -S localhost:8080
```
Comprobación: `http://localhost:8080/conectar_python.php?origen=WPT-VOR-MEX&destino=WPT-VOR-GDL` debe devolver un JSON con `"ok": true`.

---

## 5. API REST (Node)

### 5.1 Endpoints

Base: `http://localhost:8000/api`

| Método | Ruta | Descripción | Respuesta |
|---|---|---|---|
| GET | `/health` | Servidor y MongoDB activos | `200` `{ok, db, time}` · `503` si MongoDB no responde |
| GET | `/{colección}?limit=100&skip=0` | Lista paginada (máx. 500). Filtro opcional `?fuente=manual` | `200` `{total, limit, skip, items}` |
| GET | `/{colección}/:id` | Un documento | `200` · `404` |
| POST | `/{colección}` | Crear (si no envías `_id`, se genera) | `201` + `Location` · `400` · `409` si el `_id` ya existe |
| PUT | `/{colección}/:id` | Reemplazar el documento completo | `200` · `404` |
| PATCH | `/{colección}/:id` | Actualizar solo los campos enviados | `200` · `404` |
| DELETE | `/{colección}/:id` | Borrar | `204` · `404` · `409` (waypoint en uso) |
| POST | `/routes/analyze` | Analiza una ruta contra las geocercas (ver 5.4) | `200` · `400` |

Colecciones: `waypoints`, `rutas`, `geocercas`, `marcadores`, `aeronaves`, `vuelos`, `trayectorias`.

Los errores siempre tienen la forma `{ "error": "mensaje" }`. Los `_id` son **cadenas** (por ejemplo `WPT-VOR-MEX`), no `ObjectId`. Al crear un documento se agrega `audit.created_at`.

### 5.2 Ejemplos (curl)
```bash
curl http://localhost:8000/api/health
curl "http://localhost:8000/api/waypoints?limit=5"
curl http://localhost:8000/api/waypoints/WPT-VOR-MEX

# crear, modificar y borrar un waypoint
curl -X POST http://localhost:8000/api/waypoints -H "Content-Type: application/json" \
     -d '{"nombre":"PRUEBA-1","lat":21.88,"lng":-102.29,"altMode":"agl","altFt":1000}'
curl -X PATCH http://localhost:8000/api/waypoints/<_id> -H "Content-Type: application/json" -d '{"altFt":2500}'
curl -X DELETE http://localhost:8000/api/waypoints/<_id>
```
> En Windows usa Git Bash o PowerShell para estos ejemplos, o importa la colección de Postman (sección 8).

### 5.3 Modelo de datos y validaciones

Las coordenadas GeoJSON van siempre como **`[longitud, latitud]`**; las alturas en **pies**; los radios en **metros**.

| Colección | Campos principales | Validaciones |
|---|---|---|
| `waypoints` | `_id, nombre, lat, lng, ubicacion` (GeoJSON, se sincroniza solo con `lat`/`lng`), `altMode` (`agl`/`msl`), `altFt` | `nombre` obligatorio · `lat` entre −90 y 90 · `lng` entre −180 y 180. **No se puede borrar si una ruta lo usa** (409) |
| `rutas` | `_id, nombre, origen, destino` y, en las dibujadas a mano, `waypoints: [{position, waypoint_id}]` | `origen` y `destino` deben existir en `waypoints`. En las de la base deben ser distintos. Una ruta con lista de `waypoints` necesita 2 o más y todos deben existir |
| `geocercas` | `_id, nombre, descripcion, forma`: `circulo` (`centro` Point + `radio_m`) o `poligono` (`area` Polygon), `tipo` | `forma` válida · `radio_m` > 0 · el polígono necesita un anillo de 4 o más puntos |
| `marcadores` | `_id, nombre, descripcion, lat, lng, ubicacion` | Igual que los waypoints |
| `aeronaves`, `vuelos`, `trayectorias` | Datos de apoyo | Sin validación específica |

**El campo `fuente`.** Lo que el usuario dibuja en el mapa se guarda con `fuente: "manual"` y un `_id` con prefijo propio (`WPT-USR-…`, `RUT-USR-…`, `GEO-RES-…`, `MRK-USR-…`). Los datos base no traen ese campo. Esto permite:
- consultar solo lo manual (`?fuente=manual`);
- **no mezclar** los puntos de prueba con la red de navegación que usa el motor (el puente PHP los excluye);
- que las geocercas `GEO-RES-…` sí se traten como zonas "No Volar".

### 5.4 Análisis de una ruta — `POST /api/routes/analyze`
Recibe una ruta como GeoJSON y devuelve su distancia, el tiempo estimado y las geocercas que cruza (incluso **entre** dos puntos, usando Turf.js).

```json
{ "type": "FeatureCollection",
  "features": [{ "type": "Feature",
    "geometry": { "type": "LineString", "coordinates": [[-99.14, 19.4326], [-99.12, 19.4326]] },
    "properties": { "kind": "route", "name": "Prueba", "speedKt": 450 } }] }
```
Respuesta (resumen): un `Feature` con `properties.kind = "analyzed_route"`, `distanceKm`, `estimatedMinutes`, `speedKt` (450 por defecto), `hasConflicts` y `conflicts: [{id, nombre, descripcion}]`. Sin una ruta válida responde `400`.

### 5.5 Importar los datos de ejemplo
```bash
cd backend/api-node
npm run import -- ../data --drop
```
Lee cada `aero_gis.<colección>.json` de la carpeta, **vacía** esa colección (por `--drop`) y la carga. Sin `--drop` hace *upsert* por `_id` (se puede repetir sin duplicar). También crea los índices geoespaciales. Alternativa: importar los archivos con MongoDB Compass (*Add Data → Import JSON file*).

---

## 6. Puente PHP

**Qué hace:** recibe `origen` y `destino` del mapa, **lee los datos de la API de Node** (waypoints, rutas, geocercas, trayectorias), los envía al motor de Python y devuelve el resultado. Si Node no responde, usa los archivos de `../data`.

```bash
curl -X POST http://localhost:8080/conectar_python.php -H "Content-Type: application/json" \
     -d '{"origen":"WPT-VOR-MEX","destino":"WPT-VOR-NLD"}'
```

**Parámetros** (JSON por POST o *query string* por GET):

| Parámetro | Default | Descripción |
|---|---|---|
| `origen`, `destino` | — | `_id` o nombre del waypoint (p. ej. `WPT-VOR-MEX` o `MEX`). Se limpian de caracteres no válidos |
| `evitar_geocercas` | `true` | El motor evita bases militares y zonas de seguridad |
| `k_vecinos` | `2` (1–50) | Con cuántos vecinos se conecta cada waypoint |
| `tolerancia` | `0.0005` | Tolerancia de la simplificación de la ruta |
| `vuelo_id` | — | Para incluir la trayectoria de un vuelo |

**Variables de entorno** (opcionales): `PYTHON_URL` (default `http://127.0.0.1:5000/api/procesar-ruta`), `NODE_API` (`http://127.0.0.1:8000/api`), `DATA_DIR`, `CORS_ORIGINS`, `INCLUIR_MANUALES=1` (incluye en el cálculo los waypoints y rutas dibujados a mano).

**Respuestas de error:** `400` datos inválidos o waypoint inexistente · `502` no se pudo conectar con Python (el mensaje indica qué revisar) · `500` respuesta inválida o sin waypoints. La respuesta correcta incluye además `latencia_puente_ms` y `fuente_datos` (`api (MongoDB)` o `archivos JSON`).

## 7. Motor de rutas (Python)

**Cómo calcula** (explicado de forma sencilla):
1. Convierte los waypoints en una **red**: cada punto se conecta con sus vecinos más cercanos (KDTree de SciPy).
2. **Descarta los tramos que cruzan zonas restringidas** (Shapely): geocercas cuyo `_id` empieza con `GEO-BAM-` (bases militares), `GEO-SEC-` (seguridad) o `GEO-RES-` (dibujadas a mano), o con `tipo: "restringida"`. El origen y el destino **pueden estar dentro** de una zona (cinco aeropuertos comparten ubicación con una base militar). Las zonas `GEO-CTR-` (aeropuertos) **no** se evitan.
3. Busca el **camino más corto** con A\* (NetworkX), usando la distancia ortodrómica (GeoPy). Si no hay camino, reintenta con más vecinos (hasta 8).
4. Revisa **alertas** de geocercas (puntos y tramos) y **simplifica** la trayectoria con Douglas-Peucker.

**Endpoint:** `POST /api/procesar-ruta` (JSON). Entrada principal: `origen`, `destino`, `waypoints`, `geocercas`, `rutas`, `k_vecinos`, `tolerancia`, `evitar_geocercas`, `trayectoria_coords`.

**Salida:**

| Campo | Significado |
|---|---|
| `ruta` | Lista de `_id` de waypoints, en orden |
| `distancia_total_km` · `distancia_directa_extremos` | Distancia de la ruta y línea recta origen–destino (km y NM) |
| `coordenadas_simplificadas` | Puntos `[lat, lon]` de la ruta |
| `kpi_compresion_pct` · `coordenadas_originales` | Cuánto se simplificó la trayectoria |
| `alertas_geocerca` | Geocercas tocadas: `{geocerca_id, nombre, forma, coincidencias}` |
| `evadio_geocercas` · `evasion` | `true` si la ruta se calculó evitando las zonas restringidas |
| `tiempo_algoritmo_ms` | Tiempo de cálculo |

**Detalle importante:** las rutas guardadas en la base (`origen`/`destino`) se agregan a la red como **conexión directa**; por eso una ruta guardada se dibuja como una línea recta, salvo que cruce una zona restringida (entonces se rodea).

## 8. Pruebas

**Postman:** importa [`postman/AeroGIS.postman_collection.json`](postman/AeroGIS.postman_collection.json). Trae 6 carpetas, cada petición con su prueba automática:

| Carpeta | Qué prueba |
|---|---|
| 0. Salud | Servidor y MongoDB |
| 1. Waypoints (CRUD) | Listar, obtener, crear, modificar, reemplazar, borrar y los errores esperados |
| 2. Rutas | Listar, crear, modificar, borrar y error por destino inexistente |
| 3. Geocercas | Listar, crear y borrar una geocerca circular |
| 5. Puente PHP → motor Python | MEX → GDL, GDL → CUN (por nombre) y origen inexistente |
| 4. Análisis de ruta | Cruce de geocercas y ruta vacía |

La variable `baseUrl` apunta a la API (`http://localhost:8000/api`) y `phpUrl` al puente. Las peticiones llamadas *"Error esperado"* **deben** fallar: es lo correcto.

**Resultados medidos:** con los datos de ejemplo, sobre **1,081 combinaciones de aeropuertos**, sin evasión el 65% de los caminos cruzaba zonas restringidas; con la evasión, ninguno, todos con ruta y en ~20 ms de media. Ejemplo: MEX → Nuevo Laredo pasaba sobre la base militar de Monterrey (905.9 km) y ahora la rodea por San Luis Potosí (983.9 km).

## 9. Solución de problemas

| Síntoma | Causa y solución |
|---|---|
| `npm run dev` → `ENOENT … package.json` | Estás en la carpeta equivocada: entra a `backend/api-node` |
| `Cannot find package 'express'` (o `dotenv`) | Falta `npm install` |
| La API no arranca: *No se pudo conectar a MongoDB* | MongoDB no está corriendo; inícialo y revisa `MONGO_URI` |
| `/api/health` responde `503` | La API corre pero MongoDB no responde |
| `ModuleNotFoundError` en Python | Falta `pip install -r requirements.txt` (¿entorno virtual activado?) |
| PHP: *"php" no se reconoce* | PHP no está instalado o no está en el PATH |
| `502 … No se pudo conectar con Python` | `motor_areo.py` no está corriendo en el puerto 5000 |
| El navegador muestra error de **CORS** | El origen del frontend no está permitido: agrégalo a `CORS_ORIGINS` (API y puente) |
| `Address already in use` | El puerto está ocupado: cambia `PORT` o usa otro puerto con `php -S` |
| El planificador dice *"el motor no informa si evadió las zonas"* | Está corriendo un `motor_areo.py` antiguo; usa el de esta carpeta |

## 10. Limitaciones conocidas

- **Un solo usuario en red local.** No hay autenticación en la API ni control de concurrencia (si dos personas editan lo mismo, gana el último).
- La evasión de zonas considera la **posición**, no la **altitud**, y no deja **margen de seguridad** alrededor de las zonas.
- El motor solo pasa por los **waypoints existentes** de la red base.
- Los nombres de campo de la base están en español (`nombre`, `radio_m`…); el frontend los traduce en un único lugar (`frontend/src/js/services/dbSync.js`).
