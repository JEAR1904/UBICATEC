// Mapa con Leaflet (RF-01, RF-02, RF-06). Leaflet se carga en index.html como variable global L.
// Para no saturar el mapa base:
//  - solo se resaltan los edificios donde el alumno tiene clases (y el del lugar elegido);
//  - solo se muestra el marcador de la clase actual o siguiente y el del lugar elegido.
const CENTRO_ITC = [24.7878, -107.3975]; // centro del campus (datos del equipo)
const COLORES = {
  aula: '#2563eb',
  laboratorio: '#16a34a',
  departamento: '#9333ea',
  oficina: '#ea580c',
  servicio: '#0891b2',
  deporte: '#ca8a04',
};
const ESTILO_EDIFICIO = { color: '#7a1f3d', weight: 1.5, fillColor: '#7a1f3d', fillOpacity: 0.25 };

let mapa;
let capaEdificios;
let capaSeleccion;
let capaClase;
let capaRuta;
const edificios = new Map(); // id -> capa del polígono
let alElegirLugar = () => {};
let edificiosConClase = new Set();

export function iniciarMapa(idContenedor) {
  mapa = L.map(idContenedor).setView(CENTRO_ITC, 17);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 20,
    maxNativeZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(mapa);
  capaEdificios = L.layerGroup().addTo(mapa);
  capaRuta = L.layerGroup().addTo(mapa);
  capaClase = L.layerGroup().addTo(mapa);
  capaSeleccion = L.layerGroup().addTo(mapa);
  return mapa;
}

// Se guardan todos, pero no se dibuja ninguno hasta que se pidan.
export function dibujarEdificios(geojson) {
  edificios.clear();
  L.geoJSON(geojson, {
    style: ESTILO_EDIFICIO,
    onEachFeature: (f, capa) => {
      capa.bindTooltip(f.properties.nombre, { permanent: true, direction: 'center', className: 'etiqueta' });
      edificios.set(f.properties.id, capa);
    },
  });
}

// Muestra solo los edificios indicados (p. ej. donde el alumno tiene clases).
export function mostrarEdificios(ids) {
  edificiosConClase = new Set(ids);
  capaEdificios.clearLayers();
  for (const id of edificiosConClase) edificios.get(id)?.addTo(capaEdificios);
}

export function dibujarEspacios(_espacios, alElegir) {
  alElegirLugar = alElegir; // los marcadores se crean solo cuando hacen falta
}

function marcador(e, { radio = 9, etiqueta } = {}) {
  return L.circleMarker([e.lat, e.lng], {
    radius: radio,
    color: '#fff',
    weight: 2,
    fillColor: COLORES[e.categoria] || '#6b7280',
    fillOpacity: 1,
  })
    .bindTooltip(etiqueta ?? `${e.clave} · ${e.nombre}`)
    .on('click', () => alElegirLugar(e.id));
}

// Lugar elegido: su marcador y su edificio resaltado.
// Con centrar = false no mueve el mapa (lo hace la ruta al dibujarse).
export function enfocar(espacio, centrar = true) {
  capaSeleccion.clearLayers();
  const id = espacio.edificio_id ?? espacio.edificio;
  if (!edificiosConClase.has(id)) edificios.get(id)?.addTo(capaSeleccion);
  const m = marcador(espacio).addTo(capaSeleccion);
  if (centrar) acercar(espacio);
  m.openTooltip();
}

// Clase actual o siguiente: un marcador fijo con la materia.
export function marcarClase(espacio, texto) {
  capaClase.clearLayers();
  if (!espacio) return;
  marcador(espacio, { radio: 10, etiqueta: texto }).addTo(capaClase).openTooltip();
}

export function acercar(espacio) {
  mapa.stop(); // si hay una animación de zoom en curso, Leaflet ignoraría el nuevo encuadre
  mapa.setView([espacio.lat, espacio.lng], 19);
}

// Dibuja la ruta y encuadra el mapa para que se vea completa.
// Si no hay línea (mismo edificio o sin ruta), acerca al lugar.
export function dibujarRuta(feature, espacio) {
  capaRuta.clearLayers();
  if (!feature || feature.geometry.type !== 'LineString') {
    if (espacio) acercar(espacio);
    return;
  }
  const linea = L.geoJSON(feature, { style: { color: '#dc2626', weight: 5, dashArray: '8 6' } });
  linea.addTo(capaRuta);
  mapa.stop();
  mapa.fitBounds(linea.getBounds(), { padding: [40, 40] });
}

export function limpiarRuta() {
  capaRuta.clearLayers();
}
