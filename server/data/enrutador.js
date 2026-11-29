// Calcula rutas a pie siguiendo los andadores del campus (datos/andadores.geojson).
// Los andadores se convierten en un grafo y se busca el camino más corto (Dijkstra).

const UNION_M = 6; // puntos a menos de 6 m se consideran el mismo cruce

// Proyección local a metros (suficiente para un campus).
const aMetros = ([lng, lat]) => [lng * 111320 * Math.cos((lat * Math.PI) / 180), lat * 110540];
const distancia = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function proyectarEnSegmento(p, a, b) {
  const [ax, ay] = a, [bx, by] = b;
  const dx = bx - ax, dy = by - ay;
  const largo2 = dx * dx + dy * dy;
  const t = largo2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / largo2)) : 0;
  return { t, punto: [ax + t * dx, ay + t * dy] };
}

export function crearEnrutador(lineas) {
  const nodos = []; // { lnglat, m }
  const vecinos = []; // vecinos[i] = Map(j -> metros)

  function nodoPara(lnglat) {
    const m = aMetros(lnglat);
    const existente = nodos.findIndex((n) => distancia(n.m, m) < UNION_M);
    if (existente >= 0) return existente;
    nodos.push({ lnglat, m });
    vecinos.push(new Map());
    return nodos.length - 1;
  }

  function unir(i, j) {
    if (i === j) return;
    const d = distancia(nodos[i].m, nodos[j].m);
    vecinos[i].set(j, d);
    vecinos[j].set(i, d);
  }

  function separar(i, j) {
    vecinos[i].delete(j);
    vecinos[j].delete(i);
  }

  // 1. Cada vértice de cada andador es un nodo; los vértices consecutivos se unen.
  for (const coords of lineas) {
    let anterior = null;
    for (const c of coords) {
      const actual = nodoPara(c);
      if (anterior !== null) unir(anterior, actual);
      anterior = actual;
    }
  }

  const segmentos = () => {
    const lista = [];
    vecinos.forEach((mapa, i) => mapa.forEach((_d, j) => { if (i < j) lista.push([i, j]); }));
    return lista;
  };

  // 2. Cruces en "T": si el extremo de un andador cae sobre otro, se parte ese segmento.
  for (let v = 0; v < nodos.length; v++) {
    for (const [a, b] of segmentos()) {
      if (v === a || v === b) continue;
      const { t, punto } = proyectarEnSegmento(nodos[v].m, nodos[a].m, nodos[b].m);
      if (t > 0 && t < 1 && distancia(punto, nodos[v].m) < UNION_M) {
        separar(a, b);
        unir(a, v);
        unir(v, b);
      }
    }
  }

  // Engancha un punto (origen o destino) al andador más cercano.
  function enganchar(lnglat) {
    const m = aMetros(lnglat);
    let mejor = null;
    for (const [a, b] of segmentos()) {
      const { t, punto } = proyectarEnSegmento(m, nodos[a].m, nodos[b].m);
      const d = distancia(m, punto);
      if (!mejor || d < mejor.d) {
        const [la, lb] = [nodos[a].lnglat, nodos[b].lnglat];
        mejor = { d, a, b, t, punto, lnglat: [la[0] + t * (lb[0] - la[0]), la[1] + t * (lb[1] - la[1])] };
      }
    }
    return mejor;
  }

  function dijkstra(inicio, distInicial, fin, distFinal) {
    // inicio/fin: Map(nodo -> metros desde el punto enganchado)
    const dist = new Map(distInicial);
    const previo = new Map();
    const pendientes = new Set(dist.keys());
    const visitados = new Set();
    let mejorFin = { total: Infinity, nodo: null };

    while (pendientes.size) {
      let u = null;
      for (const n of pendientes) if (u === null || dist.get(n) < dist.get(u)) u = n;
      pendientes.delete(u);
      visitados.add(u);
      if (distFinal.has(u)) {
        const total = dist.get(u) + distFinal.get(u);
        if (total < mejorFin.total) mejorFin = { total, nodo: u };
      }
      for (const [v, d] of vecinos[u]) {
        if (visitados.has(v)) continue;
        const nueva = dist.get(u) + d;
        if (!dist.has(v) || nueva < dist.get(v)) {
          dist.set(v, nueva);
          previo.set(v, u);
          pendientes.add(v);
        }
      }
    }
    if (mejorFin.nodo === null) return null;
    const camino = [];
    for (let n = mejorFin.nodo; n !== undefined; n = previo.get(n)) camino.unshift(n);
    return { camino, metros: mejorFin.total };
  }

  return function calcular(origenLngLat, destinoLngLat) {
    if (!nodos.length) return null;
    const ini = enganchar(origenLngLat);
    const fin = enganchar(destinoLngLat);
    if (!ini || !fin) return null;

    const distIni = new Map([[ini.a, distancia(ini.punto, nodos[ini.a].m)], [ini.b, distancia(ini.punto, nodos[ini.b].m)]]);
    const distFin = new Map([[fin.a, distancia(fin.punto, nodos[fin.a].m)], [fin.b, distancia(fin.punto, nodos[fin.b].m)]]);

    let coords;
    let metros;
    const mismoSegmento = new Set([ini.a, ini.b, fin.a, fin.b]).size === 2;
    if (mismoSegmento) {
      coords = [ini.lnglat, fin.lnglat];
      metros = distancia(ini.punto, fin.punto);
    } else {
      const r = dijkstra(ini, distIni, fin, distFin);
      if (!r) return null;
      coords = [ini.lnglat, ...r.camino.map((n) => nodos[n].lnglat), fin.lnglat];
      metros = r.metros;
    }
    metros += ini.d + fin.d;
    return { coordenadas: [origenLngLat, ...coords, destinoLngLat], metros };
  };
}
