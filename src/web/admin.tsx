import { useState } from 'react'
import type { ReactNode } from 'react'
import { api, useDatos, useOperacion } from './api.tsx'
import type { Rol } from './api.tsx'
import { Boton, Datos, Dialogo, Estado, folio, Indicadores, Mensaje, mesaNombre, monto, Tabla, textoEstado, Titulo } from './ui.tsx'

type Tipo = 'usuarios' | 'platos' | 'categorias' | 'mesas' | 'estaciones'
type Registro = {
  id: string; nombre?: string; activo?: boolean; activa?: boolean; rol?: Rol; numero?: number; capacidad?: number;
  estado?: string; platos?: number; pendientes?: number; categoria?: string; categoria_id?: string; estacion?: string;
  estacion_cocina_id?: string | null; disponible?: boolean; precio_vigente?: string
}
type Formulario = { nombre: string; pin: string; rol: Rol; numero: string; capacidad: string;
  precio: string; categoria: string; estacion: string }

const roles: Rol[] = ['MESERO', 'COCINERO', 'CAJERO', 'ADMINISTRADOR']
const vistas: Record<Tipo, { singular: string; titulo: string; texto: string; columnas: string[] }> = {
  usuarios: { singular: 'usuario', titulo: 'Usuarios', texto: 'Gestiona las cuentas, el rol de acceso y el estado de cada usuario.',
    columnas: ['Nombre', 'Rol', 'Estado', 'PIN'] },
  platos: { singular: 'plato', titulo: 'Carta · Platos', texto: 'Gestiona el catálogo y asigna a cada plato la estación que lo prepara.',
    columnas: ['Plato', 'Categoría', 'Precio', 'Estado', 'Disponibilidad', 'Estación'] },
  categorias: { singular: 'categoría', titulo: 'Carta · Categorías', texto: 'Organiza los platos con categorías activas y un nombre único.',
    columnas: ['Categoría', 'Estado', 'Platos activos'] },
  mesas: { singular: 'mesa', titulo: 'Gestión de mesas', texto: 'Registra mesas, configura su capacidad y consulta su estado operativo.',
    columnas: ['Mesa', 'Capacidad', 'Estado', 'Operación'] },
  estaciones: { singular: 'estación', titulo: 'Estaciones de cocina', texto: 'Gestiona las estaciones que reciben los ítems de los pedidos.',
    columnas: ['Estación', 'Estado', 'Pendientes', 'Platos asignados'] },
}

function cargar(registro?: Registro): Formulario {
  return {
    nombre: registro?.nombre ?? '', pin: '', rol: registro?.rol ?? 'MESERO', numero: registro?.numero?.toString() ?? '',
    capacidad: registro?.capacidad?.toString() ?? '', precio: registro?.precio_vigente ?? '',
    categoria: registro?.categoria_id ?? '', estacion: registro?.estacion_cocina_id ?? '',
  }
}

function activo(r: Registro) {
  return r.activo ?? r.activa ?? true
}

function cuerpo(tipo: Tipo, valor: Formulario, activa: boolean) {
  switch (tipo) {
    case 'usuarios': return { nombre: valor.nombre, rol: valor.rol, activo: activa, pin: valor.pin || undefined }
    case 'platos': return {
      nombre: valor.nombre, precio: valor.precio.replace(',', '.'), activo: activa,
      categoriaId: valor.categoria, estacionId: valor.estacion || null,
    }
    case 'mesas': return { numero: Number(valor.numero), capacidad: Number(valor.capacidad), activa }
    default: return { nombre: valor.nombre, activa }
  }
}

function celdas(tipo: Tipo, r: Registro): ReactNode[] {
  const femenino = tipo === 'mesas' || tipo === 'categorias' || tipo === 'estaciones'
  const estado = <Estado valor={activo(r) ? (femenino ? 'Activa' : 'Activo') : (femenino ? 'Inactiva' : 'Inactivo')}
    color={activo(r) ? 'green' : 'gray'} />
  switch (tipo) {
    case 'usuarios': return [r.nombre, textoEstado(r.rol ?? ''), estado, '••••••']
    case 'platos': return [
      r.nombre, r.categoria, monto(r.precio_vigente ?? '0'), estado,
      <Estado valor={r.disponible ? 'Disponible' : 'No disponible'} color={r.disponible ? 'green' : 'red'} />,
      r.estacion ?? 'Sin asignar',
    ]
    case 'categorias': return [r.nombre, estado, r.platos + ' platos activos']
    case 'mesas': return [mesaNombre(r.numero ?? 0), r.capacidad + ' personas', estado, <Estado valor={r.activa ? r.estado ?? '' : '—'} />]
    case 'estaciones': return [r.nombre, estado, r.pendientes + ' ítems', r.platos + ' platos']
  }
}

export function Gestion({ tipo, ir }: { tipo: Tipo; ir: (ruta: string) => void }) {
  const ruta = '/admin/' + tipo
  const carga = useDatos<Registro[]>(ruta)
  const categorias = useDatos<Registro[]>(tipo === 'platos' ? '/admin/categorias' : null)
  const estaciones = useDatos<Registro[]>(tipo === 'platos' ? '/admin/estaciones' : null)
  const [form, setForm] = useState<Formulario>(cargar)
  const [edicion, setEdicion] = useState<{ registro?: Registro; asignar?: boolean }>()
  const [estado, setEstado] = useState<Registro>()
  const op = useOperacion()
  const info = vistas[tipo]
  function abrir(registro?: Registro, asignar = false) {
    op.setError('')
    setForm(cargar(registro))
    setEdicion({ registro, asignar })
  }
  function campo(clave: keyof Formulario, etiqueta: string, opciones: { tipo?: string; patron?: string; min?: number; max?: number; opcional?: boolean } = {}) {
    return <label>{etiqueta}<input type={opciones.tipo ?? 'text'} required={!opciones.opcional}
      min={opciones.min} max={opciones.max} maxLength={clave === 'pin' ? 6 : 120}
      pattern={opciones.patron} autoComplete={clave === 'pin' ? 'new-password' : 'off'} inputMode={clave === 'pin' ? 'numeric' : clave === 'precio' ? 'decimal' : undefined}
      value={form[clave]} onChange={e => setForm({ ...form, [clave]: e.target.value })} /></label>
  }
  function guardar(registro: Registro | undefined, valor: Formulario, activa: boolean, terminar: () => void) {
    void op.ejecutar(() => api(ruta + (registro ? '/' + registro.id : ''), registro ? 'PATCH' : 'POST',
      cuerpo(tipo, valor, activa)), terminar)
  }
  return <>
    <Titulo area="Administración" titulo={info.titulo} texto={info.texto}
      accion={<Boton tono="primary" onClick={() => abrir()}>+ Registrar {info.singular}</Boton>} />
    {(tipo === 'platos' || tipo === 'categorias') && <div className="filtros">
      <Boton tono={tipo === 'platos' ? 'primary' : 'plain'} onClick={() => ir('/admin/platos')}>Platos</Boton>
      <Boton tono={tipo === 'categorias' ? 'primary' : 'plain'} onClick={() => ir('/admin/categorias')}>Categorías</Boton>
    </div>}
    <Datos carga={carga}><Tabla amplia encabezados={[...info.columnas, 'Edición', 'Acción']}
      filas={(carga?.datos ?? []).map(r => ({ id: r.id, celdas: [
        ...celdas(tipo, r), <Boton onClick={() => abrir(r)} aria-label={'Editar ' + (r.nombre ?? mesaNombre(r.numero ?? 0))}>Editar</Boton>,
        <div className="acciones">
          {tipo === 'platos' && activo(r) && <Boton onClick={() => abrir(r, true)}>Asignar</Boton>}
          <Boton onClick={() => { op.setError(''); setEstado(r) }}>{activo(r) ? 'Desactivar' : 'Reactivar'}</Boton>
        </div>,
      ] }))} /></Datos>
    {edicion && <Dialogo titulo={edicion.asignar ? 'Asignar estación' : (edicion.registro ? 'Editar ' : 'Registrar ') + info.singular}
      cerrar={() => { if (!op.pendiente) setEdicion(undefined) }}>
      <form onSubmit={e => { e.preventDefault(); guardar(edicion.registro, form, edicion.registro ? activo(edicion.registro) : true, () => setEdicion(undefined)) }}>
        {tipo === 'mesas' ? <>
          {campo('numero', 'Número de mesa', { tipo: 'number', min: 1, max: 9999 })}
          {campo('capacidad', 'Capacidad', { tipo: 'number', min: 1, max: 999 })}
        </> : !edicion.asignar && campo('nombre', 'Nombre')}
        {tipo === 'usuarios' && <>
          <label>Rol<select value={form.rol} onChange={e => setForm({ ...form, rol: e.target.value as Rol })}>
            {roles.map(r => <option key={r} value={r}>{textoEstado(r)}</option>)}</select></label>
          {campo('pin', edicion.registro ? 'Nuevo PIN (opcional)' : 'PIN de seis dígitos', {
            tipo: 'password', patron: '[0-9]{6}', opcional: Boolean(edicion.registro),
          })}
        </>}
        {tipo === 'platos' && <>
          {!edicion.asignar && <>
            {campo('precio', 'Precio vigente (S/)')}
            <label>Categoría<select required value={form.categoria} onChange={e => setForm({ ...form, categoria: e.target.value })}>
              <option value="">Selecciona una categoría</option>
              {(categorias?.datos ?? []).filter(c => c.activa || c.id === form.categoria).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select></label>
          </>}
          <label>Estación<select value={form.estacion} onChange={e => setForm({ ...form, estacion: e.target.value })}>
            <option value="">Sin asignar</option>
            {(estaciones?.datos ?? []).filter(c => c.activa).map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select></label>
        </>}
        <Mensaje texto={op.error} tono="error" /><div className="acciones al-final">
          <Boton type="submit" tono="primary" disabled={op.pendiente}>{edicion.asignar ? 'Guardar estación' : 'Guardar'}</Boton></div>
      </form>
    </Dialogo>}
    {estado && <Dialogo titulo={(activo(estado) ? 'Desactivar ' : 'Reactivar ') + info.singular} cerrar={() => { if (!op.pendiente) setEstado(undefined) }}>
      <p>Confirma el cambio para {estado.nombre ?? mesaNombre(estado.numero ?? 0)}.</p>
      <Mensaje texto={op.error} tono="error" /><div className="acciones al-final">
        <Boton tono={activo(estado) ? 'danger' : 'primary'} disabled={op.pendiente} onClick={() => guardar(estado, cargar(estado), !activo(estado), () => setEstado(undefined))}>
          {activo(estado) ? 'Confirmar desactivación' : 'Confirmar reactivación'}</Boton></div>
    </Dialogo>}
  </>
}

const tiposReporte = {
  ventas: ['Ventas', 'Ventas locales por fecha de pago · Delivery por fecha de registro'],
  tiempos: ['Tiempos de preparación', 'Pedidos e ítems por fecha en que el pedido pasó a Listo'],
  canales: ['Pedidos por canal', 'Fecha de envío a cocina'],
}
type TipoReporte = keyof typeof tiposReporte
type Importe = { canal: string; metodo?: string; total: string; cantidad: number }
type Tiempo = { numero: string; canal: string; plato: string; estacion: string; segundos_pedido: number; segundos_item: number }

function duracion(segundos: number) {
  return Math.floor(segundos / 60) + ' min ' + segundos % 60 + ' s'
}

function Ventas({ filas }: { filas: Importe[] }) {
  const local = filas.filter(r => r.canal !== 'DELIVERY')
  const sumar = (rs: Importe[]) => rs.reduce((n, r) => n + Math.round(Number(r.total) * 100), 0) / 100
  const origen = ['SALON', 'PARA_LLEVAR', 'DELIVERY'].map(canal => ({
    canal, importe: sumar(filas.filter(r => r.canal === canal)),
  }))
  const maximo = Math.max(1, ...origen.map(o => o.importe))
  return <>
    <Indicadores items={[
      { titulo: 'Ventas locales', valor: monto(sumar(local)), nota: 'Pagos registrados en salón y para llevar' },
      { titulo: 'Pagos locales', valor: local.reduce((n, r) => n + r.cantidad, 0), tono: 'blue',
        nota: local.filter(r => r.metodo === 'EFECTIVO').reduce((n, r) => n + r.cantidad, 0) + ' en efectivo · ' +
          local.filter(r => r.metodo === 'POS').reduce((n, r) => n + r.cantidad, 0) + ' con POS' },
      { titulo: 'Delivery externo', valor: monto(origen[2].importe), nota: 'Calculado desde el pedido registrado', tono: 'violet' },
    ]} />
    <div className="reportes-dos">
      <section className="panel contenido"><h2>Importe por origen</h2>
        {origen.map(o => <div className="barra-reporte" key={o.canal}>
          <strong>{o.canal === 'DELIVERY' ? 'Delivery externo' : textoEstado(o.canal)}</strong>
          <progress aria-label={textoEstado(o.canal)} className={o.canal.toLowerCase()} value={o.importe} max={maximo} />
          <strong>{monto(o.importe)}</strong></div>)}
      </section>
      <Tabla encabezados={['Grupo', 'Origen', 'Importe']} filas={origen.map(o => ({ id: o.canal,
        celdas: [o.canal === 'DELIVERY' ? 'Pagado externamente' : 'Pago local', textoEstado(o.canal), monto(o.importe)],
      }))} />
    </div>
  </>
}

export function Reportes() {
  const hoy = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima', dateStyle: 'short' }).format(new Date())
  const [tipo, setTipo] = useState<TipoReporte>('ventas')
  const [desde, setDesde] = useState(hoy)
  const [hasta, setHasta] = useState(hoy)
  const [consulta, setConsulta] = useState({ tipo, desde, hasta, revision: 0 })
  const ruta = '/reportes/' + consulta.tipo + '?desde=' + consulta.desde + '&hasta=' + consulta.hasta + '&r=' + consulta.revision
  const carga = useDatos<Importe[] | Tiempo[]>(ruta, false)
  return <>
    <Titulo area="Administración" titulo="Reportes" texto="Consulta indicadores por período con el criterio de fecha de cada reporte." />
    <div className="filtros">{(Object.keys(tiposReporte) as TipoReporte[]).map(t => <Boton key={t}
      tono={t === tipo ? 'primary' : 'plain'} aria-pressed={t === tipo} onClick={() => { setTipo(t); setConsulta({ ...consulta, tipo: t }) }}>
      {tiposReporte[t][0]}</Boton>)}</div>
    <form className="panel barra-pedido" onSubmit={e => { e.preventDefault(); setConsulta({ tipo, desde, hasta, revision: consulta.revision + 1 }) }}>
      <label>Desde<input type="date" required value={desde} onChange={e => setDesde(e.target.value)} /></label>
      <label>Hasta<input type="date" required value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <Boton type="submit" tono="primary">Consultar</Boton><small>{tiposReporte[tipo][1]}</small>
    </form>
    <Datos carga={carga}>{carga?.datos?.length === 0 ? <p className="panel sin-datos">No hay datos en el período seleccionado.</p>
      : consulta.tipo === 'ventas' ? <Ventas filas={(carga?.datos ?? []) as Importe[]} />
      : consulta.tipo === 'canales' ? <Tabla encabezados={['Canal', 'Pedidos', 'Total']} filas={((carga?.datos ?? []) as Importe[]).map(r => ({
        id: r.canal, celdas: [<Estado valor={r.canal} />, r.cantidad, monto(r.total)],
      }))} />
      : <Tabla encabezados={['Pedido', 'Canal', 'Plato', 'Estación', 'Tiempo del pedido', 'Tiempo del ítem']}
        filas={((carga?.datos ?? []) as Tiempo[]).map((r, i) => ({
          id: String(i), celdas: [folio(r.numero), <Estado valor={r.canal} />, r.plato, r.estacion, duracion(r.segundos_pedido), duracion(r.segundos_item)],
        }))} />}</Datos>
  </>
}
