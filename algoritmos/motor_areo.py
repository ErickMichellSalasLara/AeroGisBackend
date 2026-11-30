import math
import time
from flask import Flask, jsonify, request
from geopy.distance import great_circle
import networkx as nx
from scipy.spatial import KDTree
from shapely.geometry import LineString, Point, Polygon
from shapely.prepared import prep

app = Flask(__name__)

# Zonas que NO se pueden cruzar: bases militares (BAM), zonas de seguridad (SEC) y geocercas dibujadas a mano (RES).
# Las CTR (aeropuertos) no se evitan: son el espacio aéreo donde se despega y se aterriza.
PREFIJOS_RESTRINGIDOS = ("GEO-BAM-", "GEO-SEC-", "GEO-RES-")  # RES = geocercas dibujadas a mano en el mapa (No Volar)
K_VECINOS_MAX = 8  # si al evadir el grafo queda sin camino, se reintenta con más vecinos hasta este valor


def calcular_distancia_tramo(coord_origen: tuple[float, float], coord_destino: tuple[float, float]) -> float:
    """Distancia ortodrómica en km entre dos coordenadas (lat, lon) usando geopy."""
    return great_circle(coord_origen, coord_destino).kilometers


def calcular_distancia_aerea(origen: tuple[float, float], destino: tuple[float, float]) -> dict[str, float]:
    distancia = great_circle(origen, destino)
    return {
        "km": round(distancia.km, 2),
        "Nm": round(distancia.nautical, 2),
    }


def normalizar_waypoints(waypoints_data) -> tuple[dict[str, tuple[float, float]], dict[str, str]]:
    coords_por_id: dict[str, tuple[float, float]] = {}
    alias_a_id: dict[str, str] = {}

    if isinstance(waypoints_data, dict):
        for clave, par in waypoints_data.items():
            if isinstance(par, (list, tuple)) and len(par) >= 2:
                coords_por_id[str(clave)] = (float(par[0]), float(par[1]))
        return coords_por_id, alias_a_id

    if isinstance(waypoints_data, list):
        for wpt in waypoints_data:
            if not isinstance(wpt, dict):
                continue
            wpt_id = str(wpt.get("_id") or wpt.get("nombre") or "").strip()
            if not wpt_id:
                continue

            if "lat" in wpt and "lng" in wpt:
                lat, lon = float(wpt["lat"]), float(wpt["lng"])
            elif isinstance(wpt.get("ubicacion"), dict) and len(wpt["ubicacion"].get("coordinates", [])) >= 2:
                lon, lat = float(wpt["ubicacion"]["coordinates"][0]), float(wpt["ubicacion"]["coordinates"][1])
            else:
                continue

            coords_por_id[wpt_id] = (lat, lon)
            nombre = str(wpt.get("nombre") or "").strip()
            if nombre and nombre not in alias_a_id:
                alias_a_id[nombre] = wpt_id

    return coords_por_id, alias_a_id


def resolver_nodo(ref: str, coords_por_id: dict[str, tuple[float, float]], alias_a_id: dict[str, str]) -> str | None:
    ref = str(ref or "").strip()
    if ref in coords_por_id:
        return ref
    if ref in alias_a_id:
        return alias_a_id[ref]
    return None


def _punto_destino_geodesico(lat: float, lon: float, distancia_m: float, rumbo_deg: float) -> tuple[float, float]:
    """Calcula un punto (lat, lon) a cierta distancia en metros y rumbo en grados."""
    radio_tierra_m = 6371000.0
    lat1 = math.radians(lat)
    lon1 = math.radians(lon)
    brng = math.radians(rumbo_deg)
    ang_dist = distancia_m / radio_tierra_m

    lat2 = math.asin(
        math.sin(lat1) * math.cos(ang_dist)
        + math.cos(lat1) * math.sin(ang_dist) * math.cos(brng)
    )
    lon2 = lon1 + math.atan2(
        math.sin(brng) * math.sin(ang_dist) * math.cos(lat1),
        math.cos(ang_dist) - math.sin(lat1) * math.sin(lat2),
    )
    return (math.degrees(lat2), math.degrees(lon2))


def geocerca_a_poligono_lon_lat(geo_doc: dict, segmentos_circulo: int = 36) -> Polygon | None:
    """
    Convierte un documento de geocerca ('circulo' o 'poligono') en un Polygon de Shapely
    en coordenadas (lon, lat).
    """
    forma = geo_doc.get("forma")

    if forma == "circulo":
        centro_coords = (geo_doc.get("centro") or {}).get("coordinates") or []
        radio_m = geo_doc.get("radio_m")
        if len(centro_coords) < 2 or radio_m is None:
            return None
        lon_c, lat_c = float(centro_coords[0]), float(centro_coords[1])
        r_m = float(radio_m)
        if r_m <= 0:
            return None

        anillo = []
        for i in range(segmentos_circulo):
            ang = (360.0 / segmentos_circulo) * i
            p_lat, p_lon = _punto_destino_geodesico(lat_c, lon_c, r_m, ang)
            anillo.append((p_lon, p_lat))
        anillo.append(anillo[0])
        return Polygon(anillo)

    if forma == "poligono":
        area_coords = (geo_doc.get("area") or {}).get("coordinates") or []
        if not area_coords or not isinstance(area_coords[0], list) or len(area_coords[0]) < 3:
            return None
        anillo_lon_lat = [(float(p[0]), float(p[1])) for p in area_coords[0] if len(p) >= 2]
        if len(anillo_lon_lat) < 3:
            return None
        return Polygon(anillo_lon_lat)

    return None


def punto_en_geocerca_doc(punto_lat_lon: tuple[float, float], geo_doc: dict) -> bool:
    forma = geo_doc.get("forma")
    if forma == "circulo":
        centro_coords = (geo_doc.get("centro") or {}).get("coordinates") or []
        radio_m = geo_doc.get("radio_m")
        if len(centro_coords) < 2 or radio_m is None:
            return False
        centro_lat_lon = (float(centro_coords[1]), float(centro_coords[0]))
        return great_circle(punto_lat_lon, centro_lat_lon).meters <= float(radio_m)

    poligono = geocerca_a_poligono_lon_lat(geo_doc)
    if poligono is None:
        return False
    lat, lon = punto_lat_lon
    return bool(poligono.covers(Point(lon, lat)))


def tramo_cruza_geocerca(
    coord_a: tuple[float, float],
    coord_b: tuple[float, float],
    poligonos_geocerca: list[Polygon],
) -> bool:
    """Devuelve True si el segmento entre coord_a y coord_b intersecta alguna geocerca."""
    if not poligonos_geocerca:
        return False
    linea_tramo = LineString([(coord_a[1], coord_a[0]), (coord_b[1], coord_b[0])])
    for poly in poligonos_geocerca:
        if linea_tramo.intersects(poly):
            return True
    return False


def zonas_restringidas(geocercas: list[dict] | None, prefijos: tuple[str, ...] = PREFIJOS_RESTRINGIDOS) -> list[dict]:
    """Solo las geocercas que no se pueden cruzar, con su polígono listo para consultas rápidas."""
    zonas = []
    for geo in geocercas if isinstance(geocercas, list) else []:
        if isinstance(geo, dict) and (str(geo.get("_id", "")).startswith(tuple(prefijos)) or geo.get("tipo") == "restringida"):
            poly = geocerca_a_poligono_lon_lat(geo)
            if poly is not None:
                zonas.append({"id": geo.get("_id"), "poly": poly, "prep": prep(poly)})
    return zonas


def tramo_cruza_zonas(coord_a, coord_b, zonas: list[dict], permitidas: set) -> bool:
    """True si el tramo toca alguna zona restringida que no esté en 'permitidas'."""
    if not zonas:
        return False
    linea = LineString([(coord_a[1], coord_a[0]), (coord_b[1], coord_b[0])])
    return any(z["id"] not in permitidas and z["prep"].intersects(linea) for z in zonas)


def construir_grafo_evadiendo_geocercas(
    diccionario_coordenadas: dict[str, tuple[float, float]],
    geocercas: list[dict] | None = None,
    k_vecinos: int = 3,
    rutas_conocidas: list[dict] | None = None,
    origen_id: str | None = None,
    destino_id: str | None = None,
) -> nx.Graph:
    """
    Construye el grafo en NetworkX usando KDTree y evita aristas que crucen geocercas.
    Si un nodo cae dentro de una geocerca (y no es origen ni destino), se excluye del tránsito.
    """
    grafo_aereo = nx.Graph()
    zonas = zonas_restringidas(geocercas)

    # Zonas que contienen al origen o al destino (p. ej. el VOR de Monterrey cae dentro de su base militar):
    # los tramos que salen o llegan a esos extremos pueden tocarlas; si no, el aeropuerto quedaría aislado.
    zonas_de_extremo: dict[str, set] = {}
    for extremo in (origen_id, destino_id):
        if extremo in diccionario_coordenadas:
            lat_e, lon_e = diccionario_coordenadas[extremo]
            zonas_de_extremo[extremo] = {z["id"] for z in zonas if z["prep"].covers(Point(lon_e, lat_e))}

    def permitidas_de(*nodos: str) -> set:
        return set().union(*(zonas_de_extremo.get(n, set()) for n in nodos))

    nodos_permitidos: list[str] = []
    for nodo, coord in diccionario_coordenadas.items():
        coord_t = tuple(coord)
        en_zona_prohibida = any(z["prep"].covers(Point(coord_t[1], coord_t[0])) for z in zonas)

        # Permitimos origen/destino aunque estén cerca o dentro de un CTR, pero evitamos usar nodos prohibidos intermedios
        if not en_zona_prohibida or nodo in (origen_id, destino_id):
            grafo_aereo.add_node(nodo, posicion=coord_t)
            nodos_permitidos.append(nodo)

    if len(nodos_permitidos) >= 2:
        puntos = [grafo_aereo.nodes[n]["posicion"] for n in nodos_permitidos]
        arbol = KDTree(puntos)
        # Buscamos un poco más de vecinos (ej. k_vecinos + 3) para tener rutas alternativas si un vecino cruza geocerca
        k_consulta = min(max(k_vecinos + 3, 4), len(nodos_permitidos))

        for i, nodo_origen in enumerate(nodos_permitidos):
            _, indices = arbol.query(puntos[i], k=k_consulta)
            indices_iter = [indices] if k_consulta == 1 else indices

            for idx_vecino in indices_iter:
                if idx_vecino == i:
                    continue
                nodo_destino = nodos_permitidos[idx_vecino]
                if grafo_aereo.has_edge(nodo_origen, nodo_destino):
                    continue

                coord_a = puntos[i]
                coord_b = puntos[idx_vecino]
                if not tramo_cruza_zonas(coord_a, coord_b, zonas, permitidas_de(nodo_origen, nodo_destino)):
                    distancia_km = calcular_distancia_tramo(coord_a, coord_b)
                    grafo_aereo.add_edge(nodo_origen, nodo_destino, weight=distancia_km)

    if isinstance(rutas_conocidas, list):
        for ruta_doc in rutas_conocidas:
            if not isinstance(ruta_doc, dict):
                continue
            u = ruta_doc.get("origen")
            v = ruta_doc.get("destino")
            if u in grafo_aereo and v in grafo_aereo and u != v and not grafo_aereo.has_edge(u, v):
                coord_u = grafo_aereo.nodes[u]["posicion"]
                coord_v = grafo_aereo.nodes[v]["posicion"]
                if not tramo_cruza_zonas(coord_u, coord_v, zonas, permitidas_de(u, v)):
                    dist_km = calcular_distancia_tramo(coord_u, coord_v)
                    grafo_aereo.add_edge(u, v, weight=dist_km)

    return grafo_aereo


def trazar_ruta_optima(grafo_aereo: nx.Graph, origen: str, destino: str) -> tuple[list[str], float]:
    """Busca la ruta más corta con A* usando la distancia ortodrómica como heurística."""
    def heuristica(nodo_actual, nodo_meta):
        coord_actual = grafo_aereo.nodes[nodo_actual]["posicion"]
        coord_meta = grafo_aereo.nodes[nodo_meta]["posicion"]
        return calcular_distancia_tramo(coord_actual, coord_meta)

    ruta = nx.astar_path(
        grafo_aereo,
        source=origen,
        target=destino,
        heuristic=heuristica,
        weight="weight",
    )
    distancia_total_km = nx.path_weight(grafo_aereo, ruta, weight="weight")
    return ruta, distancia_total_km


def simplificar_ruta(coords_lat_lon: list[tuple[float, float]], tolerancia: float = 0.0005):
    originales = len(coords_lat_lon)
    if originales <= 2:
        return [list(c) for c in coords_lat_lon], 0.0

    linea = LineString([(lon, lat) for lat, lon in coords_lat_lon])
    simplificada = linea.simplify(tolerancia, preserve_topology=True)
    coords_simplificadas = [[lat, lon] for lon, lat in simplificada.coords]

    reducidas = len(coords_simplificadas)
    compresion_pct = ((originales - reducidas) * 100.0) / originales
    return coords_simplificadas, compresion_pct


def ejecutar_motor_json(data: dict) -> dict:
    inicio = time.perf_counter()

    coords_por_id, alias_a_id = normalizar_waypoints(data.get("waypoints") or data.get("coordenadas") or [])
    origen_id = resolver_nodo(data.get("origen"), coords_por_id, alias_a_id)
    destino_id = resolver_nodo(data.get("destino"), coords_por_id, alias_a_id)

    k_vecinos = int(data.get("k_vecinos", 3))
    geocercas = data.get("geocercas") or []
    rutas_conocidas = data.get("rutas") or []
    tolerancia = float(data.get("tolerancia", 0.0005))

    if not origen_id or not destino_id:
        raise ValueError("El origen o destino no coincide con ningún waypoint (_id o nombre).")

    evitar = bool(data.get("evitar_geocercas", True))
    evadio_geocercas = False
    ruta_nodos = None
    if evitar:
        # Si al descartar tramos prohibidos no hay camino, se reintenta con más vecinos antes de rendirse.
        for k in range(k_vecinos, max(k_vecinos, K_VECINOS_MAX) + 1):
            grafo = construir_grafo_evadiendo_geocercas(
                coords_por_id,
                geocercas=geocercas,
                k_vecinos=k,
                rutas_conocidas=rutas_conocidas,
                origen_id=origen_id,
                destino_id=destino_id,
            )
            try:
                ruta_nodos, distancia_km = trazar_ruta_optima(grafo, origen_id, destino_id)
                evadio_geocercas = True
                break
            except (nx.NetworkXNoPath, nx.NodeNotFound):
                continue
    if ruta_nodos is None:
        # Respaldo: sin evasión (o si las zonas cerraron todos los caminos). La bandera queda en False.
        grafo_sin_poda = construir_grafo_evadiendo_geocercas(
            coords_por_id,
            geocercas=None,
            k_vecinos=k_vecinos,
            rutas_conocidas=rutas_conocidas,
            origen_id=origen_id,
            destino_id=destino_id,
        )
        ruta_nodos, distancia_km = trazar_ruta_optima(grafo_sin_poda, origen_id, destino_id)

    trayectoria_raw = data.get("trayectoria_coords") or []
    coords_trayectoria: list[tuple[float, float]] = []
    for item in trayectoria_raw:
        if isinstance(item, dict) and isinstance(item.get("ubicacion"), dict):
            c = item["ubicacion"].get("coordinates") or []
            if len(c) >= 2:
                coords_trayectoria.append((float(c[1]), float(c[0])))
        elif isinstance(item, (list, tuple)) and len(item) >= 2:
            coords_trayectoria.append((float(item[0]), float(item[1])))

    coords_base = coords_trayectoria if len(coords_trayectoria) >= 2 else [coords_por_id[n] for n in ruta_nodos]

    poligonos_geo = []
    if isinstance(geocercas, list):
        for geo in geocercas:
            if isinstance(geo, dict):
                poly = geocerca_a_poligono_lon_lat(geo)
                if poly is not None:
                    poligonos_geo.append((geo, poly))

    alertas_geocerca = []
    for geo, poly in poligonos_geo:
        coincidencias = []
        for nodo in ruta_nodos:
            if punto_en_geocerca_doc(coords_por_id[nodo], geo):
                coincidencias.append(nodo)
        for idx in range(len(ruta_nodos) - 1):
            a = coords_por_id[ruta_nodos[idx]]
            b = coords_por_id[ruta_nodos[idx + 1]]
            if LineString([(a[1], a[0]), (b[1], b[0])]).intersects(poly):
                coincidencias.append(f"tramo:{ruta_nodos[idx]}->{ruta_nodos[idx + 1]}")
        for idx, pt in enumerate(coords_trayectoria):
            if punto_en_geocerca_doc(pt, geo):
                coincidencias.append(f"trayectoria[{idx}]")
        if coincidencias:
            alertas_geocerca.append({
                "geocerca_id": geo.get("_id"),
                "nombre": geo.get("nombre"),
                "forma": geo.get("forma"),
                "coincidencias": sorted(set(coincidencias)),
            })

    coords_simplificadas, compresion_pct = simplificar_ruta(coords_base, tolerancia=tolerancia)
    distancia_resumen = calcular_distancia_aerea(coords_base[0], coords_base[-1])
    tiempo_algoritmo_ms = (time.perf_counter() - inicio) * 1000.0

    return {
        "ok": True,
        "ruta": ruta_nodos,
        # True = la ruta se calculó evitando las zonas BAM/SEC. (Antes quedaba en False siempre que hubiera cualquier alerta,
        # y las CTR de origen y destino siempre generan alerta.)
        "evadio_geocercas": evadio_geocercas,
        "evasion": {"activa": evitar, "evadio": evadio_geocercas},
        "distancia_total_km": round(distancia_km, 2),
        "distancia_directa_extremos": distancia_resumen,
        "coordenadas_originales": len(coords_base),
        "coordenadas_simplificadas": coords_simplificadas,
        "kpi_compresion_pct": round(compresion_pct, 2),
        "alertas_geocerca": alertas_geocerca,
        "tiempo_algoritmo_ms": round(tiempo_algoritmo_ms, 2),
    }


@app.post("/api/procesar-ruta")
def api_procesar_ruta():
    if not request.is_json:
        return jsonify({"ok": False, "error": "Se esperaba un cuerpo JSON."}), 400
    try:
        payload = request.get_json(force=True)
        respuesta = ejecutar_motor_json(payload)
        return jsonify(respuesta), 200
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 400


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)