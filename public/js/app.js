import { api } from './api.js';
import * as mapa from './mapa.js';
import { cargarHorario, irASiguienteClase, obtenerClases, buscarSiguienteClase } from './horario.js';

const $ = (sel) => document.querySelector(sel);
const NOMBRE_CATEGORIA = {
  aula: 'Aula',
  laboratorio: 'Laboratorio',
  departamento: 'Departamento',
  oficina: 'Oficina',
  servicio: 'Servicio',
  deporte: 'Área deportiva',
};

let categoriaActual = '';
let origenes = [];
let edificiosOrigen = [];

// ---------- Inicio ----------
async function iniciar() {
  mapa.iniciarMapa('mapa');
  const [edificios, espacios, listaOrigenes] = await Promise.all([
    api.edificios(),
    api.espacios(),
    api.origenes(),
  ]);
  origenes = listaOrigenes;
  edificiosOrigen = edificios.features
    .map((f) => f.properties)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  mapa.dibujarEdificios(edificios);
  mapa.dibujarEspacios(espacios, abrirFicha);
  agruparEspacios(espacios);
  mostrarEdificiosLista();
  conectarEventos();

  const alumno = await cargarPerfil();
  if (alumno && !alumno.visitante) await prepararClases(espacios);
}

// Resalta solo los edificios donde el alumno tiene clase y marca su clase actual o siguiente.
async function prepararClases(espacios) {
  try {
    const clases = await obtenerClases();
    mapa.mostrarEdificios(clases.map((c) => c.edificio_id).filter(Boolean));
    const siguiente = buscarSiguienteClase(clases);
    const espacio = siguiente && espacios.find((e) => e.id === siguiente.espacio_id);
    if (espacio) {
      const cuando = siguiente.esHoy ? 'hoy' : `el ${siguiente.dia}`;
      mapa.marcarClase(espacio, `${siguiente.materia} · ${siguiente.aula} · ${cuando} ${siguiente.inicio}`);
    }
  } catch (error) {
    console.error(error);
  }
}

// ---------- Lugares (RF-03, RF-04) ----------
// Sin búsqueda ni filtro se listan los edificios; al buscar o filtrar,
// los lugares (aulas, laboratorios, oficinas…) que coinciden.
let espaciosPorEdificio = new Map();

// Un edificio sin aulas registradas tiene un solo lugar con clave "ED-…".
const sinAulas = (lista) => lista.length === 1 && lista[0].clave.startsWith('ED-');

function agruparEspacios(espacios) {
  espaciosPorEdificio = new Map();
  for (const e of espacios) {
    if (!espaciosPorEdificio.has(e.edificio)) espaciosPorEdificio.set(e.edificio, []);
    espaciosPorEdificio.get(e.edificio).push(e);
  }
  for (const lista of espaciosPorEdificio.values()) {
    lista.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  }
}

function detalleEdificio(lugares) {
  if (sinAulas(lugares)) {
    return lugares[0].categoria === 'aula' ? 'Aulas por registrar' : NOMBRE_CATEGORIA[lugares[0].categoria];
  }
  if (lugares.length === 1) return NOMBRE_CATEGORIA[lugares[0].categoria];
  return `${lugares.length} lugares`;
}

function mostrarEdificiosLista() {
  const ul = $('#resultados');
  ul.innerHTML = '';
  for (const ed of edificiosOrigen) {
    const lugares = espaciosPorEdificio.get(ed.id) ?? [];
    if (!lugares.length) continue;
    const detalle = detalleEdificio(lugares);
    const li = document.createElement('li');
    li.innerHTML = `<strong>${ed.nombre}</strong><small>${ed.clave} · ${detalle}</small>`;
    li.addEventListener('click', () => abrirEdificio(ed.id));
    ul.appendChild(li);
  }
}

function mostrarLugares(lista) {
  const ul = $('#resultados');
  ul.innerHTML = '';
  if (!lista.length) {
    ul.innerHTML = '<li><small>Sin resultados</small></li>';
    return;
  }
  for (const e of lista) {
    const li = document.createElement('li');
    const detalle = [e.clave, NOMBRE_CATEGORIA[e.categoria], e.planta].filter(Boolean).join(' · ');
    li.innerHTML = `<strong>${e.nombre}</strong><small>${detalle}</small>`;
    li.addEventListener('click', () => abrirFicha(e.id));
    ul.appendChild(li);
  }
}

async function actualizarLugares() {
  const texto = $('#buscar-lugar').value;
  if (!texto && !categoriaActual) {
    mostrarEdificiosLista();
    return;
  }
  let lista = texto ? (await api.buscar(texto)).espacios : await api.espacios();
  if (categoriaActual) lista = lista.filter((e) => e.categoria === categoriaActual);
  mostrarLugares(lista);
}

// ---------- Menú del panel en celular ----------
// En celular el panel (lista, docentes, ficha) es un menú que se abre y se cierra con el botón ☰.
const esCelular = () => window.matchMedia('(max-width: 768px)').matches;

function abrirPanel(abrir) {
  const boton = $('#btn-menu');
  $('.panel').classList.toggle('abierto', abrir);
  boton.setAttribute('aria-expanded', String(abrir));
  boton.textContent = abrir ? '✕ Cerrar' : '☰ Menú';
}

// ---------- Ficha del edificio (RF-05, RF-06) ----------
// La ficha reemplaza a la lista (botón "Volver") para que no quede hasta abajo.
function mostrarFicha(visible) {
  const vista = document.querySelector('.pestana.activa')?.dataset.vista ?? 'lugares';
  $('#ficha').hidden = !visible;
  $('#vista-lugares').hidden = visible || vista !== 'lugares';
  $('#vista-docentes').hidden = visible || vista !== 'docentes';
  $('.panel').scrollTop = 0;
  if (visible && esCelular()) abrirPanel(true);
}

// origenClase: { edificioId, texto } cuando se abre desde el horario y hubo una clase antes.
// masCercana: el origen por defecto es la entrada con la ruta más corta ("Mi siguiente clase").
function abrirFicha(espacioId, origenClase = null, masCercana = false) {
  const e = [...espaciosPorEdificio.values()].flat().find((x) => x.id === espacioId);
  if (e) abrirEdificio(e.edificio, e.id, origenClase, masCercana);
}

// Entrada con la ruta a pie más corta hasta el lugar (null si ninguna tiene ruta).
async function entradaMasCercana(espacioId) {
  const rutas = await Promise.all(
    origenes.map((o) => api.ruta(espacioId, o.id).then((r) => ({ id: o.id, metros: r.properties.metros ?? Infinity })).catch(() => null)),
  );
  const conRuta = rutas.filter((r) => r && Number.isFinite(r.metros)).sort((a, b) => a.metros - b.metros);
  return conRuta[0]?.id ?? null;
}

async function abrirEdificio(edificioId, espacioId, origenClase = null, masCercana = false) {
  const ed = edificiosOrigen.find((x) => x.id === edificioId);
  const lugares = espaciosPorEdificio.get(edificioId) ?? [];
  if (!ed || !lugares.length) return;
  const elegir = lugares.length > 1; // con un solo lugar no hace falta la lista
  const ficha = $('#ficha');
  ficha.innerHTML = `
    <button id="volver" class="volver">← Volver</button>
    <h2>${ed.nombre}</h2>
    <small>${ed.clave} · ${detalleEdificio(lugares)}</small>
    ${elegir ? `
      <label for="destino">¿A qué lugar vas?</label>
      <select id="destino">${lugares.map((l) => `<option value="${l.id}">${l.nombre}${l.planta ? ` · ${l.planta}` : ''}</option>`).join('')}</select>` : ''}
    <div id="detalle-lugar"></div>
    <label for="origen">¿Desde dónde vienes?</label>
    <select id="origen">
      ${origenClase ? `<optgroup label="Vengo de"><option value="${origenClase.edificioId}" selected>${origenClase.texto}</option></optgroup>` : ''}
      <optgroup label="Entradas">${origenes.map((o) => `<option value="${o.id}">${o.nombre}</option>`).join('')}</optgroup>
      <optgroup label="Estoy en un edificio">${edificiosOrigen.map((o) => `<option value="${o.id}">${o.nombre}</option>`).join('')}</optgroup>
    </select>
    <p id="indicaciones"></p>`;

  const destinoActual = () => (elegir ? $('#destino').value : lugares[0].id);
  const elegirLugar = (id) => {
    const e = lugares.find((l) => l.id === id);
    mapa.enfocar(e, false); // el encuadre lo hace la ruta
    mapa.limpiarRuta();
    $('#indicaciones').textContent = '';
    $('#detalle-lugar').innerHTML = `
      ${sinAulas(lugares) ? '' : `<small>${[e.clave, NOMBRE_CATEGORIA[e.categoria], e.planta].filter(Boolean).join(' · ')}</small>`}
      ${e.foto ? `<img src="/${e.foto}" alt="Foto de ${e.nombre}" loading="lazy" />` : ''}
      <p>${e.descripcion ?? ''}</p>`;
    history.replaceState(null, '', `#lugar/${e.id}`); // RF-11: enlace directo
  };

  if (elegir) {
    if (espacioId) $('#destino').value = espacioId;
    $('#destino').addEventListener('change', () => {
      elegirLugar(destinoActual());
      mostrarRuta(destinoActual());
    });
  }
  $('#volver').addEventListener('click', () => {
    mostrarFicha(false);
    mapa.limpiarRuta();
    history.replaceState(null, '', location.pathname);
  });
  // La ruta se muestra en cuanto se abre la ficha y se recalcula al cambiar el origen.
  $('#origen').addEventListener('change', () => mostrarRuta(destinoActual()));
  elegirLugar(destinoActual());
  mostrarFicha(true);
  // "Mi siguiente clase": si no viene de otra clase, arranca desde la entrada más cercana (se puede cambiar).
  if (masCercana && !origenClase) {
    const cercana = await entradaMasCercana(destinoActual());
    const opcion = cercana && $(`#origen option[value="${cercana}"]`);
    if (opcion) {
      opcion.selected = true;
      opcion.textContent += ' (la más cercana)';
    }
  }
  mostrarRuta(destinoActual());
}

// ---------- Abrir un lugar desde otra vista (p. ej. "Mi horario") ----------
function irALugares() {
  const pestana = document.querySelector('.pestana[data-vista="lugares"]');
  if (!pestana.classList.contains('activa') || $('.contenido').hidden) pestana.click();
}

window.addEventListener('ubicatec:abrir-lugar', async (ev) => {
  const { espacioId, origenClase, masCercana } = ev.detail;
  irALugares();
  abrirFicha(espacioId, origenClase, masCercana);
});

async function mostrarRuta(id) {
  const origen = $('#origen').value;
  const espacio = [...espaciosPorEdificio.values()].flat().find((x) => x.id === id);
  try {
    const ruta = await api.ruta(id, origen);
    mapa.dibujarRuta(ruta, espacio);
    $('#indicaciones').textContent = ruta.properties.indicaciones ?? '';
    $('#indicaciones').classList.toggle('aviso', Boolean(ruta.properties.aproximada));
    // En celular, en cuanto sale la ruta se cierra el menú para ver el mapa (con ☰ se vuelve a abrir).
    if (esCelular()) abrirPanel(false);
  } catch {
    mapa.dibujarRuta(null, espacio);
    $('#indicaciones').textContent = 'Todavía no hay ruta registrada desde ese punto.';
  }
}

// ---------- Docentes (RF-07) ----------
async function actualizarDocentes() {
  const lista = await api.docentes($('#buscar-docente').value);
  const ul = $('#resultados-docentes');
  ul.innerHTML = '';
  for (const d of lista) {
    const horario = d.horario.map((h) => `${h.dia} ${h.inicio}–${h.fin}`).join(', ') || 'Sin horario';
    const li = document.createElement('li');
    li.innerHTML = `<strong>${d.nombre}</strong><small>${d.departamento} · ${d.espacio_nombre ?? ''}</small><small>${horario}</small>`;
    if (d.espacio) li.addEventListener('click', () => abrirFicha(d.espacio));
    ul.appendChild(li);
  }
  if (!lista.length) ul.innerHTML = '<li><small>Sin resultados</small></li>';
}

// ---------- Eventos ----------
function conectarEventos() {
  $('#buscar-lugar').addEventListener('input', actualizarLugares);

  $('#btn-siguiente-clase').addEventListener('click', async () => {
    const boton = $('#btn-siguiente-clase');
    boton.disabled = true;
    try {
      const clase = await irASiguienteClase();
      if (!clase) {
        boton.textContent = 'No tienes clases registradas';
      } else if (!clase.espacio_id) {
        boton.textContent = `${clase.materia}: ${clase.aula} aún no está en el mapa`;
      } else {
        const cuando = clase.esHoy ? 'hoy' : `el ${clase.dia}`;
        boton.textContent = `Siguiente: ${clase.materia} · ${clase.aula} · ${cuando} ${clase.inicio}`;
      }
    } finally {
      boton.disabled = false;
    }
  });
  $('#buscar-docente').addEventListener('input', actualizarDocentes);

  $('#btn-menu').addEventListener('click', () => abrirPanel(!$('.panel').classList.contains('abierto')));

  $('#filtros').addEventListener('click', (ev) => {
    const boton = ev.target.closest('.filtro');
    if (!boton) return;
    document.querySelectorAll('.filtro').forEach((b) => b.classList.toggle('activo', b === boton));
    categoriaActual = boton.dataset.categoria;
    actualizarLugares();
  });

  document.querySelectorAll('.pestana[data-vista]').forEach((boton) =>
    boton.addEventListener('click', () => {
      document.querySelectorAll('.pestana[data-vista]').forEach((b) => b.classList.toggle('activa', b === boton));
      const vista = boton.dataset.vista;
      $('#vista-lugares').hidden = vista !== 'lugares';
      $('#vista-docentes').hidden = vista !== 'docentes';
      $('.contenido').hidden = vista === 'horario';
      $('#vista-horario').hidden = vista !== 'horario';
      $('#ficha').hidden = true;

      if (vista === 'horario') {
        cargarHorario();
      } else {
        window.dispatchEvent(new Event('resize'));

        if (vista === 'docentes') actualizarDocentes();
        if (vista === 'lugares') actualizarLugares();
        if (esCelular()) abrirPanel(true);
      }
    }),
  );

  const enlace = location.hash.match(/^#lugar\/(.+)$/);
  if (enlace) abrirFicha(decodeURIComponent(enlace[1]));
}

iniciar().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('afterbegin', '<p style="padding:1rem;color:#b91c1c">No se pudo cargar UbicaTec. ¿Está corriendo el servidor?</p>');
});


// ---------- Cerrar sesion ----------
document.querySelector('#btn-logout').addEventListener('click', async () => {
  const boton = document.querySelector('#btn-logout');
  boton.disabled = true;

  try {
    const respuesta = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin'
    });

    if (!respuesta.ok) {
      throw new Error('No se pudo cerrar la sesión');
    }

    window.location.replace('/login.html');

  } catch (error) {
    alert(error.message);
    boton.disabled = false;
  }
});

// ---------- Perfil del alumno ----------
async function cargarPerfil() {
  try {
    const respuesta = await fetch('/api/auth/perfil', {
      credentials: 'same-origin',
      cache: 'no-store'
    });

    if (respuesta.status === 401) {
      window.location.replace('/login.html');
      return null;
    }

    if (!respuesta.ok) {
      throw new Error('No se pudo cargar el perfil');
    }

    const alumno = await respuesta.json();

    // Visitante: sin "Mi horario", "Mi siguiente clase" ni "Docentes" (datos sensibles).
    if (alumno.visitante) {
      document.querySelector('#pestana-horario').hidden = true;
      document.querySelector('#pestana-docentes').hidden = true;
      document.querySelector('#btn-logout').textContent = 'Iniciar sesión';
      return alumno;
    }

    document.querySelector('#btn-siguiente-clase').hidden = false;

    document.querySelector('#nombre-alumno').textContent =
      alumno.nombre;

    document.querySelector('#control-alumno').textContent =
      alumno.numero_control;

    document.querySelector('#perfil-usuario').hidden = false;
    return alumno;

  } catch (error) {
    console.error(error);
    return null;
  }
}