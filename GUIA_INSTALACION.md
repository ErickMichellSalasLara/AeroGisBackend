# AeroGIS — Guía de instalación y puesta en marcha (paso a paso)

Esta guía permite instalar y ejecutar **todo el sistema** desde cero (base de datos, backend y frontend) y explica cómo **subirlo a GitHub** para compartirlo. Tiempo estimado: 20–30 minutos la primera vez.

> Los comandos están escritos para **Git Bash** (Windows) o una terminal de Linux/Mac. En Windows, evita PowerShell para los comandos de `npm`, porque su política de ejecución puede bloquearlos.

---

## Parte 1 — Qué instalar

| Herramienta | Versión | Para qué | Cómo verificar |
|---|---|---|---|
| **Git** | cualquiera reciente | Descargar y subir el proyecto | `git --version` |
| **Node.js** | 18 o superior | API y servidor del frontend | `node -v` y `npm -v` |
| **Python** | 3.10 o superior | Motor de rutas | `python --version` (en Windows también `py --version`) |
| **PHP** | 8.0 o superior | Puente hacia el motor | `php -v` |
| **MongoDB Community Server** | 6 o superior | Base de datos | `mongosh --version` o abrir Compass |
| **MongoDB Compass** *(opcional)* | — | Ver la base de datos | — |
| **Postman** *(opcional)* | — | Probar la API | — |

**Notas de instalación**
- **Windows – PHP:** descarga el zip de *windows.php.net* (versión x64), descomprímelo en `C:\php` y agrega esa carpeta al **PATH**. Alternativa: instalar XAMPP y usar su `php.exe`. No hace falta activar la extensión curl.
- **Windows – Python:** al instalar marca *"Add Python to PATH"*.
- **MongoDB:** en el instalador elige *"Install as a Service"* (queda corriendo solo) y, si quieres, instala Compass.
- Cierra y vuelve a abrir la terminal después de instalar algo, para que reconozca los comandos nuevos.

---

## Parte 2 — Obtener el proyecto

```bash
git clone https://github.com/TU-USUARIO/aerogis.git
cd aerogis
```
*(Si tienes el proyecto en un `.zip`, descomprímelo y entra a la carpeta `AeroGIS`.)*

La estructura es:
```
AeroGIS/
├── frontend/    La aplicación web (mapa)
├── backend/     api-node/ · puente-php/ · motor-python/ · data/ · postman/
└── docs/        Esta guía
```

---

## Parte 3 — Puesta en marcha

Abrirás **cuatro terminales** (una por servicio) y el navegador. Sigue el orden.

### Paso 1 — MongoDB
Verifica que esté corriendo. Con Compass: conéctate a `mongodb://127.0.0.1:27017`; si conecta, está listo.

### Paso 2 — API de Node (terminal 1)
```bash
cd backend/api-node
npm install
npm run import -- ../data --drop
npm run dev
```
- `npm install` descarga las dependencias (solo la primera vez).
- `npm run import` carga los datos de ejemplo en MongoDB (base `aero_gis`, 7 colecciones).
- `npm run dev` arranca la API en el puerto **8000**.

**Comprobación:** abre `http://localhost:8000/api/health`. Debe mostrar `"ok": true` y `"db": "aero_gis"`.
**Comprobación de datos:** `http://localhost:8000/api/waypoints?limit=2` debe mostrar `"total": 97`.

### Paso 3 — Motor de rutas en Python (terminal 2)
```bash
cd backend/motor-python
python -m venv .venv
source .venv/Scripts/activate        # Windows (Git Bash)     |  Linux/Mac: source .venv/bin/activate
pip install -r requirements.txt
python motor_areo.py
```
En Windows, si `python` no responde, usa `py` en lugar de `python`.
**Comprobación:** debe mostrar `Running on http://127.0.0.1:5000`.

### Paso 4 — Puente PHP (terminal 3)
```bash
cd backend/puente-php
php -S localhost:8080
```
**Comprobación:** abre
`http://localhost:8080/conectar_python.php?origen=WPT-VOR-MEX&destino=WPT-VOR-GDL`
Debe mostrar un JSON con `"ok": true` y `"ruta": ["WPT-VOR-MEX", "WPT-VOR-GDL"]`.

### Paso 5 — Frontend (terminal 4)
```bash
cd frontend/src
npx serve .
```
La primera vez `npx` pregunta si instala `serve`: responde **`y`**. Al terminar muestra una dirección (normalmente `http://localhost:3000`). Ábrela en el navegador.

> **Importante:** si la dirección **no** es el puerto 3000 (por ejemplo `3001`), el navegador bloqueará las peticiones por CORS. Agrega esa dirección a la variable `CORS_ORIGINS` (archivo `backend/api-node/.env` y variable de entorno del PHP) y reinicia ambos. Alternativa sin instalar nada: `python -m http.server 3000` dentro de `frontend/src` (en Windows a veces sirve mal los archivos `.js`; si falla, usa `npx serve`).

**Inicio de sesión:** es una **simulación**: acepta cualquier correo válido (por ejemplo `asesor@correo.com`) y una contraseña de 6 o más caracteres.

---

## Parte 4 — Verificar que todo funciona (recorrido de 10 minutos)

| # | Qué hacer | Qué debes ver |
|---|---|---|
| 1 | Mirar el encabezado | El indicador **BD** en **verde** (base de datos conectada) |
| 2 | Alejar el mapa a México | Círculos de colores: azul (aeropuertos), rojo (bases militares), fucsia (zonas de seguridad) y una leyenda abajo a la izquierda |
| 3 | Botón **Planificar ruta** (arriba a la derecha): Origen **MEX**, Destino **NLD**, casilla "Evitar zonas…" **activada** → *Calcular ruta* | Línea cian **MEX → SLP → … → NLD**, 983.9 km, mensaje "Evasión activa" y 2 alertas de aeropuerto |
| 4 | Repetir con la casilla **desactivada** | La ruta pasa por Monterrey, sobre la base militar (≈ 905.9 km) y aparece su alerta |
| 5 | Botón **✈ Simular vuelo** | Un avión recorre la ruta; hay pausa, velocidades y repetir |
| 6 | Modo **Waypoint** o **Ruta** de la barra superior: dibuja puntos (en el modo Ruta, `Enter` termina) | Aparecen en **Elementos del proyecto** y el indicador **BD** parpadea en ámbar y vuelve a verde |
| 7 | Recargar la página (`F5`) | Lo dibujado **sigue ahí**: se cargó desde MongoDB |
| 8 | Abrir `http://localhost:8000/api/rutas?fuente=manual` | La ruta que dibujaste, guardada en la base |
| 9 | Importar la colección de Postman (`backend/postman/`) y ejecutar las carpetas | Todas las pruebas en verde (las "Error esperado" deben fallar) |

---

## Parte 5 — Orden de arranque y detener todo

| Orden | Servicio | Puerto | Terminal |
|---|---|---|---|
| 1 | MongoDB | 27017 | (servicio) |
| 2 | API Node | 8000 | 1 |
| 3 | Motor Python | 5000 | 2 |
| 4 | Puente PHP | 8080 | 3 |
| 5 | Frontend | 3000 | 4 |

Para **detener** un servicio: `Ctrl + C` en su terminal. La siguiente vez solo necesitas los comandos de arranque (`npm run dev`, `python motor_areo.py`, `php -S localhost:8080`, `npx serve .`); la instalación ya está hecha.

---

## Parte 6 — Subir el proyecto a GitHub

### 6.1 Antes de subir
- El archivo `.gitignore` ya excluye `node_modules`, `.env` y entornos virtuales: **no se suben** (se regeneran con `npm install` y `pip install`).
- El repositorio **no contiene contraseñas ni claves**.
- La carpeta `backend/data/` contiene los datos de ejemplo del proyecto. Confirma con tu equipo o con el CIO que se pueden compartir y usa un repositorio **privado**.

### 6.2 Crear el repositorio en GitHub
1. Entra a github.com → **New repository**.
2. Nombre: `aerogis`. Visibilidad: **Private**.
3. **No** marques *Add a README* ni *.gitignore* (ya existen en el proyecto).
4. Pulsa **Create repository** y copia la dirección que muestra (`https://github.com/TU-USUARIO/aerogis.git`).

### 6.3 Subirlo desde tu computadora
Dentro de la carpeta `AeroGIS`:
```bash
git init
git add .
git status            # revisa la lista: NO deben aparecer node_modules ni .env
git commit -m "AeroGIS: versión inicial para revisión"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/aerogis.git
git push -u origin main
```
Si Git pide identificarte la primera vez:
```bash
git config --global user.name "Tu Nombre"
git config --global user.email "tu-correo@ejemplo.com"
```
GitHub puede pedir iniciar sesión en el navegador o un *Personal Access Token* en lugar de contraseña (Settings → Developer settings → Personal access tokens).

### 6.4 Compartirlo con tu asesor
En el repositorio: **Settings → Collaborators → Add people** y escribe su usuario o correo de GitHub. Después envíale la dirección del repositorio y esta guía (`docs/GUIA_INSTALACION.md`).

### 6.5 Subir cambios futuros
```bash
git add .
git commit -m "Describe aquí qué cambió"
git push
```

---

## Parte 7 — Problemas frecuentes

| Síntoma | Solución |
|---|---|
| `npm run dev` → `ENOENT … package.json` | Estás en la carpeta equivocada. Entra a `backend/api-node` |
| `Cannot find package 'express'` o `'dotenv'` | Falta `npm install` en `backend/api-node` |
| La API dice que no puede conectar a MongoDB | MongoDB no está corriendo. Inicia el servicio y revisa con Compass |
| El indicador **BD** está en rojo | La API (Node) no está corriendo o MongoDB está apagado |
| `"php" no se reconoce` | PHP no está instalado o no está en el PATH (ver Parte 1) |
| `ModuleNotFoundError` en Python | Falta `pip install -r requirements.txt` o no activaste el entorno virtual |
| Error de **CORS** en la consola del navegador (F12) | El puerto del frontend no está en `CORS_ORIGINS` (ver Paso 5) |
| Planificar ruta: *"No se pudo conectar con localhost:8080"* | El puente PHP no está corriendo |
| `502 … No se pudo conectar con Python` | `motor_areo.py` no está corriendo |
| Las zonas de colores no aparecen | La API (puerto 8000) no estaba encendida al abrir la página: arráncala y recarga con `F5` |
| Los cambios del frontend no se reflejan | Recarga sin caché con `Ctrl + F5` |
| `Address already in use` | El puerto está ocupado: cierra el programa que lo usa o cambia de puerto |

Para más detalle técnico del backend, consulta [`backend/README.md`](../backend/README.md).
