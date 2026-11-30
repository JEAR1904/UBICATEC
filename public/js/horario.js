const DIAS = [
  ['lunes', 'Lunes'],
  ['martes', 'Martes'],
  ['miercoles', 'Miércoles'],
  ['jueves', 'Jueves'],
  ['viernes', 'Viernes'],
  ['sabado', 'Sábado']
];

const COLORES = [
  '#fff3b2',
  '#f5b5ce',
  '#b0ded9',
  '#afe1f5',
  '#daebc6',
  '#dfc8ed',
  '#ffd9b3',
  '#c7d2fe',
  '#fecaca'
];

const $ = (sel) => document.querySelector(sel);

function minutos(hora) {
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

function formatoHora(valor) {
  const h = String(Math.floor(valor / 60)).padStart(2, '0');
  const m = String(valor % 60).padStart(2, '0');
  return `${h}:${m}`;
}

async function consultar(ruta) {
  const respuesta = await fetch('/api/auth/' + ruta, {
    credentials: 'same-origin',
    cache: 'no-store'
  });

  if (respuesta.status === 401) {
    window.location.replace('/login.html');
    throw new Error('Sesión expirada');
  }

  if (!respuesta.ok) {
    throw new Error('No se pudo consultar el horario');
  }

  return respuesta.json();
}

function mostrarResumen(clases) {
  const materias = new Set(clases.map(c => c.materia));

  const horas = clases.reduce(
    (total, c) => total + minutos(c.fin) - minutos(c.inicio),
    0
  ) / 60;

  const indicadores = [
    [materias.size, 'Materias'],
    [clases.length, 'Clases semanales'],
    [horas + ' h', 'Horas semanales']
  ];

  const resumen = $('#horario-resumen');
  resumen.replaceChildren();

  for (const [valor, etiqueta] of indicadores) {
    const tarjeta = document.createElement('div');
    tarjeta.className = 'horario-indicador';

    const numero = document.createElement('strong');
    numero.textContent = valor;

    const texto = document.createElement('span');
    texto.textContent = etiqueta;

    tarjeta.append(numero, texto);
    resumen.appendChild(tarjeta);
  }
}

function mostrarTabla(clases) {
  const contenedor = $('#horario-tabla');
  contenedor.replaceChildren();

  const dias = DIAS.filter(
    ([id]) => id !== 'sabado' || clases.some(c => c.dia === id)
  );

  const materias = [...new Set(
    clases.map(c => c.materia)
  )].sort();

  const colores = new Map(
    materias.map((m, i) => [m, COLORES[i % COLORES.length]])
  );

  const inicio = Math.min(...clases.map(c => minutos(c.inicio)));
  const fin = Math.max(...clases.map(c => minutos(c.fin)));

  const tabla = document.createElement('table');
  tabla.className = 'tabla-horario';

  const encabezado = tabla.createTHead().insertRow();

  for (const titulo of ['Hora', ...dias.map(d => d[1])]) {
    const th = document.createElement('th');
    th.textContent = titulo;
    encabezado.appendChild(th);
  }

  const cuerpo = tabla.createTBody();

  for (let hora = inicio; hora < fin; hora += 60) {
    const fila = cuerpo.insertRow();

    const celdaHora = fila.insertCell();
    celdaHora.className = 'horario-hora';
    celdaHora.textContent = formatoHora(hora);

    for (const [dia] of dias) {
      const clase = clases.find(c =>
        c.dia === dia &&
        minutos(c.inicio) <= hora &&
        minutos(c.fin) > hora
      );

      // La celda ya esta cubierta por una clase de varias horas.
      if (clase && minutos(clase.inicio) < hora) {
        continue;
      }

      const celda = fila.insertCell();

      if (!clase) continue;

      celda.rowSpan = Math.ceil(
        (minutos(clase.fin) - minutos(clase.inicio)) / 60
      );

      const bloque = document.createElement('div');
      bloque.className = 'horario-clase';
      bloque.style.backgroundColor = colores.get(clase.materia);

      const nombre = document.createElement('strong');
      nombre.textContent = clase.materia;

      const aula = document.createElement('span');
      aula.textContent = 'Aula: ' + clase.aula;

      const horario = document.createElement('small');
      horario.textContent = clase.inicio + ' - ' + clase.fin;

      bloque.append(nombre, aula, horario);

      // Tocar la clase abre su aula en el mapa.
      if (clase.espacio_id) {
        bloque.setAttribute('role', 'button');
        bloque.tabIndex = 0;
        bloque.title = 'Ver ' + clase.aula + ' en el mapa';
        const abrir = () => abrirEnMapa(clase.espacio_id, buscarClaseAnterior(clases, clase));
        bloque.addEventListener('click', abrir);
        bloque.addEventListener('keydown', (e) => { if (e.key === 'Enter') abrir(); });
      } else {
        bloque.classList.add('sin-ubicacion');
        bloque.title = 'Esta aula todavía no está en el mapa';
      }

      celda.appendChild(bloque);
    }
  }

  contenedor.appendChild(tabla);
}

// La clase anterior (si hay) se ofrece como origen de la ruta; el alumno puede cambiarlo.
// automatica: la ruta se dibuja sola (botón "Mi siguiente clase"); si no, en celular se pide con "Cómo llegar".
function abrirEnMapa(espacioId, anterior = null, automatica = false) {
  const origenClase = anterior && {
    edificioId: anterior.edificio_id,
    texto: `Mi clase anterior: ${anterior.materia} (${anterior.aula})`,
  };
  window.dispatchEvent(new CustomEvent('ubicatec:abrir-lugar', { detail: { espacioId, origenClase, automatica } }));
}

// Última clase del mismo día que termina antes de que empiece esta.
export function buscarClaseAnterior(clases, clase) {
  return clases
    .filter((c) => c.dia === clase.dia && c.id !== clase.id && c.edificio_id)
    .filter((c) => minutos(c.fin) <= minutos(clase.inicio))
    .sort((a, b) => minutos(b.fin) - minutos(a.fin))[0] ?? null;
}

// ---------- Mi siguiente clase ----------
const DIA_POR_NUMERO = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

// Devuelve la clase en curso o la próxima de la semana, según la hora del dispositivo.
export function buscarSiguienteClase(clases, ahora = new Date()) {
  const hoy = ahora.getDay();
  const minutoActual = ahora.getHours() * 60 + ahora.getMinutes();

  for (let salto = 0; salto < 7; salto++) {
    const dia = DIA_POR_NUMERO[(hoy + salto) % 7];
    const delDia = clases
      .filter(c => c.dia === dia)
      .filter(c => salto > 0 || minutos(c.fin) > minutoActual)
      .sort((a, b) => minutos(a.inicio) - minutos(b.inicio));
    if (delDia.length) return { ...delDia[0], esHoy: salto === 0 };
  }
  return null;
}

export const obtenerClases = () => consultar('horario');

export async function irASiguienteClase() {
  const clases = await consultar('horario');
  const clase = buscarSiguienteClase(clases);
  if (!clase) return null;
  if (clase.espacio_id) abrirEnMapa(clase.espacio_id, buscarClaseAnterior(clases, clase), true);
  return clase;
}

export async function cargarHorario() {
  const mensaje = $('#horario-mensaje');
  const tabla = $('#horario-tabla');

  mensaje.hidden = true;
  tabla.hidden = true;
  tabla.replaceChildren();
  $('#horario-resumen').replaceChildren();

  try {
    const [alumno, clases] = await Promise.all([
      consultar('perfil'),
      consultar('horario')
    ]);

    $('#horario-alumno').textContent =
      alumno.nombre + ' | ' + alumno.carrera;

    mostrarResumen(clases);

    if (!clases.length) {
      mensaje.textContent = 'Horario pendiente de registrar.';
      mensaje.hidden = false;
      return;
    }

    mostrarTabla(clases);
    tabla.hidden = false;

  } catch (error) {
    mensaje.textContent = error.message;
    mensaje.hidden = false;
    console.error(error);
  }
}