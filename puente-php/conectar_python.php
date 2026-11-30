<?php
/**
 * PUENTE PHP: mapa (frontend)  ->  este archivo  ->  motor de Python (Flask)  ->  respuesta al mapa.
 *
 * Cambios respecto a script.php (la lógica de parámetros y la llamada a Python es la misma):
 *   1. CORS + respuesta a OPTIONS: sin esto el navegador bloquea las peticiones del mapa.
 *   2. Los datos (waypoints, geocercas, rutas, trayectorias) se leen de la API local (Node -> MongoDB),
 *      de modo que siempre son los de la base. Si la API no responde, usa los archivos aero_gis.*.json
 *      que estén junto a este archivo (o en DATA_DIR).
 *   3. Funciona con o sin la extensión curl de PHP (si no carga, usa streams nativos).
 *   4. Timeout de 10 s para Python (2 s se queda corto) y mensajes de error que dicen qué revisar.
 *
 * Configuración opcional por variables de entorno: PYTHON_URL, NODE_API, DATA_DIR, CORS_ORIGINS.
 */

// ---------- Configuración ----------
$PYTHON_URL = getenv('PYTHON_URL') ?: 'http://127.0.0.1:5000/api/procesar-ruta';
$NODE_API   = rtrim(getenv('NODE_API') ?: 'http://127.0.0.1:8000/api', '/');
$DATA_DIR   = getenv('DATA_DIR') ?: __DIR__;
// Orígenes del frontend permitidos. Ojo: "localhost" y "127.0.0.1" cuentan como orígenes distintos.
$ORIGENES   = array_map('trim', explode(',', getenv('CORS_ORIGINS') ?: 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5500,http://127.0.0.1:5500'));

// ---------- Cabeceras y CORS ----------
header('Content-Type: application/json; charset=utf-8');
$origen_http = $_SERVER['HTTP_ORIGIN'] ?? '';
if (in_array($origen_http, $ORIGENES, true)) {
    header('Access-Control-Allow-Origin: ' . $origen_http);
    header('Vary: Origin');
}
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') { // "preflight" del navegador
    http_response_code(204);
    exit;
}

// ---------- Utilidades ----------
function responder(int $status, array $datos): void {
    http_response_code($status);
    echo json_encode($datos, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
    exit;
}

// Petición HTTP que funciona CON o SIN la extensión curl de PHP (si curl no carga, usa streams nativos).
// Devuelve [status|null, cuerpo|null, mensaje_de_error].
function httpRequest(string $metodo, string $url, ?string $cuerpo, int $timeoutMs): array {
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT_MS => $timeoutMs, CURLOPT_CONNECTTIMEOUT_MS => 1000]);
        if ($metodo === 'POST') {
            curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $cuerpo ?? '', CURLOPT_HTTPHEADER => ['Content-Type: application/json']]);
        }
        $raw = curl_exec($ch);
        $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $error = curl_error($ch);
        curl_close($ch);
        return $raw === false ? [null, null, $error] : [$status, $raw, ''];
    }
    $contexto = stream_context_create(['http' => [
        'method' => $metodo,
        'header' => "Content-Type: application/json\r\n",
        'content' => $cuerpo ?? '',
        'timeout' => $timeoutMs / 1000,
        'ignore_errors' => true, // para leer también las respuestas 400/500 de Python
    ]]);
    $raw = @file_get_contents($url, false, $contexto);
    if ($raw === false) {
        return [null, null, error_get_last()['message'] ?? 'sin respuesta'];
    }
    $status = 0;
    foreach ($http_response_header ?? [] as $linea) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $linea, $m)) {
            $status = (int)$m[1];
        }
    }
    return [$status, $raw, ''];
}

function httpGetJson(string $url, int $timeoutMs = 3000): ?array {
    [$status, $raw] = httpRequest('GET', $url, null, $timeoutMs);
    if ($raw === null || $status !== 200) {
        return null;
    }
    $datos = json_decode($raw, true);
    return is_array($datos) ? $datos : null;
}

// Respaldo: lee aero_gis.<coleccion>.json (acepta también el nombre con acento "aero_gis.´geocercas.json").
function cargarJsonDb(string $dir, string $coleccion): array {
    foreach (glob($dir . '/aero_gis.*' . $coleccion . '.json') ?: [] as $archivo) {
        $datos = json_decode((string)file_get_contents($archivo), true);
        if (is_array($datos)) {
            return $datos;
        }
    }
    return [];
}

// Trae TODA una colección de la API (paginando de 500 en 500).
function cargarColeccionApi(string $nodeApi, string $coleccion): ?array {
    $items = [];
    $limit = 500;
    for ($skip = 0; ; $skip += $limit) {
        $res = httpGetJson("$nodeApi/$coleccion?limit=$limit&skip=$skip", 5000);
        if ($res === null || !isset($res['items']) || !is_array($res['items'])) {
            return null;
        }
        array_push($items, ...$res['items']);
        if (count($res['items']) < $limit) {
            return $items;
        }
    }
}

// ---------- Parámetros (JSON por POST o query string por GET) ----------
$input = json_decode((string)file_get_contents('php://input'), true);
if (!is_array($input)) {
    $input = [];
}
$origenInput  = $input['origen']  ?? ($_GET['origen']  ?? 'WPT-VOR-MEX');
$destinoInput = $input['destino'] ?? ($_GET['destino'] ?? 'WPT-VOR-GDL');
$vueloIdInput = $input['vuelo_id'] ?? ($_GET['vuelo_id'] ?? null);
$evitar       = filter_var($input['evitar_geocercas'] ?? ($_GET['evitar_geocercas'] ?? true), FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ?? true;
$kVecinos     = filter_var($input['k_vecinos'] ?? ($_GET['k_vecinos'] ?? 2), FILTER_VALIDATE_INT);
$tolerancia   = filter_var($input['tolerancia'] ?? ($_GET['tolerancia'] ?? 0.0005), FILTER_VALIDATE_FLOAT);

$origen  = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$origenInput);
$destino = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$destinoInput);
$vueloId = $vueloIdInput ? preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$vueloIdInput) : null;

if ($origen === '' || $destino === '') {
    responder(400, ['ok' => false, 'error' => 'Origen y destino son obligatorios.']);
}
if ($kVecinos === false || $kVecinos < 1 || $kVecinos > 50) {
    $kVecinos = 2;
}
if ($tolerancia === false || $tolerancia < 0) {
    $tolerancia = 0.0005;
}

// ---------- Datos: API (MongoDB) o, si no responde, archivos JSON ----------
$usarApi = httpGetJson("$NODE_API/health") !== null;
$colecciones = [];
foreach (['waypoints', 'geocercas', 'rutas', 'trayectorias'] as $nombre) {
    $colecciones[$nombre] = ($usarApi ? cargarColeccionApi($NODE_API, $nombre) : null) ?? cargarJsonDb($DATA_DIR, $nombre);
}
// Lo dibujado a mano en el mapa (fuente = "manual") NO entra a la red de navegación del motor: un waypoint de prueba
// no debe convertirse en parada de las rutas calculadas. Las geocercas manuales SÍ entran (son zonas "No Volar").
// Para incluirlos: variable de entorno INCLUIR_MANUALES=1.
if (!filter_var(getenv('INCLUIR_MANUALES') ?: '0', FILTER_VALIDATE_BOOLEAN)) {
    foreach (['waypoints', 'rutas'] as $nombre) {
        $colecciones[$nombre] = array_values(array_filter($colecciones[$nombre], fn($doc) => ($doc['fuente'] ?? '') !== 'manual'));
    }
}
if (count($colecciones['waypoints']) === 0) {
    responder(500, ['ok' => false, 'error' => 'No hay waypoints: la API de Node no responde y no hay aero_gis.waypoints.json junto al script.']);
}

$trayectoriaCoords = [];
if ($vueloId !== null && $vueloId !== '') {
    foreach ($colecciones['trayectorias'] as $tr) {
        if (($tr['vuelo_id'] ?? '') === $vueloId && isset($tr['ubicacion']['coordinates'])) {
            $trayectoriaCoords[] = $tr['ubicacion']['coordinates'];
        }
    }
}

$payloadJson = json_encode([
    'origen'             => $origen,
    'destino'            => $destino,
    'k_vecinos'          => $kVecinos,
    'tolerancia'         => $tolerancia,
    'evitar_geocercas'   => $evitar, // true: el motor evita bases militares y zonas de seguridad (requiere motor_areo.py con evasión)
    'waypoints'          => $colecciones['waypoints'],
    'geocercas'          => $colecciones['geocercas'],
    'rutas'              => $colecciones['rutas'],
    'trayectoria_coords' => $trayectoriaCoords,
]);

// ---------- Llamada al motor de Python ----------
$inicioMs = microtime(true);
[$statusCode, $respuestaRaw, $errorMsg] = httpRequest('POST', $PYTHON_URL, $payloadJson, 10000);
$latenciaPuenteMs = round((microtime(true) - $inicioMs) * 1000, 2);

if ($respuestaRaw === null) {
    responder(502, [
        'ok' => false,
        'error' => 'No se pudo conectar con Python (' . $errorMsg . '). ¿Está corriendo motor_areo.py en ' . $PYTHON_URL . '?',
        'latencia_puente_ms' => $latenciaPuenteMs,
    ]);
}

$dataRespuesta = json_decode($respuestaRaw, true);
if (!is_array($dataRespuesta)) {
    responder(500, ['ok' => false, 'error' => 'Respuesta JSON inválida desde Python.']);
}

$dataRespuesta['latencia_puente_ms'] = $latenciaPuenteMs;
$dataRespuesta['fuente_datos'] = $usarApi ? 'api (MongoDB)' : 'archivos JSON';
responder($statusCode ?: 200, $dataRespuesta);
