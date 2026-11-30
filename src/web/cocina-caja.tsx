import { useContext, useEffect, useState } from 'react'
import type { Cocina, Estacion, Item, Pago, Plato } from './api.tsx'
import { api, Contexto, useDatos, useOperacion } from './api.tsx'
import { Boton, colorEstado, Datos, Dialogo, Estado, folio, hora, Indicadores, Mensaje, mesaNombre, monto, Tabla, textoEstado, Titulo } from './ui.tsx'

export function Cola() {
  const estaciones = useDatos<Estacion[]>('/estaciones')
  const [seleccion, setSeleccion] = useState('')
  const estacion = estaciones?.datos?.find(e => e.id === seleccion) ?? estaciones?.datos?.[0]
  const ruta = estacion ? '/estaciones/' + estacion.id : null
  const carga = useDatos<Cocina[]>(ruta && ruta + '/cola')
  const [avance, setAvance] = useState<Cocina>()
  const [empacar, setEmpacar] = useState<Cocina>()
  const progreso = useDatos<{ id: string; nombre: string; total: number; listos: number }[]>(
    ruta && avance ? ruta + '/avance/' + avance.pedido_id : null,
  )
  const [ahora, setAhora] = useState(Date.now())
  const op = useOperacion()
  useEffect(() => {
    const intervalo = setInterval(() => setAhora(Date.now()), 10_000)
    return () => clearInterval(intervalo)
  }, [])
  function marcar(item: Cocina, empacado: boolean) {
    return op.ejecutar(() => api(ruta + '/items/' + item.id + '/listo', 'POST', { empacado }), () => setEmpacar(undefined))
  }
  return <>
    <Titulo area="Cocina" titulo="Cola de estación"
      texto="Prioridad de preparación / Para llevar y delivery primero, luego salón" />
    <Datos carga={estaciones}>
      <div className="division cocina-filtros"><div className="filtros">
        {estaciones?.datos?.map(e => <Boton key={e.id} tono={e.id === estacion?.id ? 'primary' : 'plain'}
          aria-pressed={e.id === estacion?.id} onClick={() => setSeleccion(e.id)}>{e.nombre}</Boton>)}
      </div>{carga?.datos && <Estado valor={carga.datos.length + (carga.datos.length === 1 ? ' ítem pendiente' : ' ítems pendientes')} color="amber" />}</div>
      {!estacion && <p className="panel sin-datos">No hay estaciones activas.</p>}
    </Datos>
    <Mensaje tono="error" texto={op.error} />
    {ruta && <Datos carga={carga}>
      {carga?.datos?.length === 0 && <p className="panel sin-datos">No hay ítems pendientes en esta estación.</p>}
      <div className="cola">{carga?.datos?.map(item => <article className="panel cocina-item" key={item.id}>
        <div className={'prioridad ' + colorEstado(item.canal)}><strong>{textoEstado(item.canal)}</strong>
          <strong>{Math.max(0, Math.floor((ahora - Date.parse(item.hora_envio)) / 60_000)).toString().padStart(2, '0')} min</strong></div>
        <div className="contenido"><h2>{folio(item.numero)}</h2>
          <div className="division origen-item"><strong>{item.mesa ? mesaNombre(item.mesa) : item.alias_cliente ?? item.codigo_app ?? textoEstado(item.canal)}</strong><strong>{hora(item.hora_envio)}</strong></div>
          <div className="micro espera">Pendiente</div><p className="cantidad-cocina"><strong>{item.cantidad} ×</strong> {item.plato}</p>
          <div className="cocina-acciones">
            <Boton className="ancho" onClick={() => setAvance(item)}>Ver avance del pedido</Boton>
            <Boton className="ancho" tono="primary" disabled={op.pendiente}
              onClick={() => item.empacar ? setEmpacar(item) : void marcar(item, false)}>Marcar ítem como listo</Boton>
          </div>
        </div>
      </article>)}</div>
    </Datos>}
    {avance && <Dialogo titulo={'Avance del pedido ' + folio(avance.numero)} cerrar={() => setAvance(undefined)}>
      <Datos carga={progreso}><Tabla encabezados={['Estación', 'Listos']}
        filas={(progreso?.datos ?? []).map(p => ({ id: p.id, celdas: [p.nombre, p.listos + ' / ' + p.total] }))}
        vacio="El pedido ya salió de la cola de esta estación." /></Datos>
    </Dialogo>}
    {empacar && <Dialogo titulo="Empacar pedido" cerrar={() => { if (!op.pendiente) setEmpacar(undefined) }}>
      <p>Este es el último ítem pendiente. Empaca {folio(empacar.numero)} antes de marcarlo como listo.</p>
      <Mensaje texto={op.error} tono="error" />
      <div className="acciones al-final"><Boton onClick={() => setEmpacar(undefined)} disabled={op.pendiente}>Volver</Boton>
        <Boton tono="primary" disabled={op.pendiente} onClick={() => marcar(empacar, true)}>Empacado y listo</Boton></div>
    </Dialogo>}
  </>
}

export function Disponibilidad() {
  const carga = useDatos<Plato[]>('/carta')
  const op = useOperacion()
  const [confirmar, setConfirmar] = useState<Plato>()
  return <>
    <Titulo area="Cocina" titulo="Disponibilidad de platos" texto="Los cambios aplican a los nuevos pedidos." />
    <Datos carga={carga}><Tabla amplia encabezados={['Plato activo', 'Categoría', 'Estación', 'Disponibilidad', 'Acción']}
      filas={(carga?.datos ?? []).map(p => ({ id: p.id, celdas: [
        p.nombre, p.categoria, p.estacion ?? 'Sin asignar',
        <Estado valor={p.disponible ? 'Disponible' : 'No disponible'} color={p.disponible ? 'green' : 'red'} />,
        <Boton onClick={() => { op.setError(''); setConfirmar(p) }} aria-label={'Cambiar disponibilidad de ' + p.nombre}>Cambiar</Boton>,
      ] }))} /></Datos>
    {confirmar && <Dialogo titulo="Cambiar disponibilidad" cerrar={() => { if (!op.pendiente) setConfirmar(undefined) }}>
      <p>Marcar {confirmar.nombre} como {confirmar.disponible ? 'no disponible' : 'disponible'}.</p>
      <Mensaje texto={op.error} tono="error" /><div className="acciones al-final">
        <Boton tono="primary" disabled={op.pendiente} onClick={() => op.ejecutar(() =>
          api('/platos/' + confirmar.id + '/disponibilidad', 'PATCH', { disponible: !confirmar.disponible }), () => setConfirmar(undefined))}>
          Confirmar cambio</Boton></div>
    </Dialogo>}
  </>
}

export function Cuentas({ ir }: { ir: (ruta: string) => void }) {
  const carga = useDatos<{ id: string; mesa: number; hora_generacion: string; total: string }[]>('/cuentas')
  return <>
    <Titulo area="Caja" titulo="Cuentas de salón por cobrar" texto="Selecciona una cuenta pendiente para registrar el pago en efectivo." />
    <Datos carga={carga}><Tabla encabezados={['Mesa', 'Cuenta', 'Generada a las', 'Estado', 'Total', 'Acción']}
      filas={(carga?.datos ?? []).map(c => ({ id: c.id, celdas: [
        mesaNombre(c.mesa), folio(c.id, 'C'), hora(c.hora_generacion), <Estado valor="GENERADA" />, monto(c.total),
        <Boton onClick={() => ir('/cuentas/' + c.id)}>Cobrar en efectivo</Boton>,
      ] }))}
      vacio="No hay cuentas pendientes de cobro." /></Datos>
  </>
}

type Vigente = { id: string; numero: string; canal: string; estado: string; hora_envio: string; hora_listo: string | null;
  alias_cliente: string | null; plataforma: string | null; codigo_app: string | null; total: string;
  items: Omit<Item, 'precio'>[] }

export function Vigentes({ mesero = false }: { mesero?: boolean }) {
  const carga = useDatos<Vigente[]>('/pedidos-vigentes')
  const [seleccion, setSeleccion] = useState('')
  const pedidos = carga?.datos ?? []
  const pedido = pedidos.find(p => p.id === seleccion) ?? pedidos[0]
  const identificar = (p: Vigente) => p.alias_cliente ?? [p.codigo_app, p.plataforma].filter(Boolean).join(' · ')
  return <>
    <Titulo area={mesero ? 'Salón' : 'Caja'} titulo="Pedidos de caja vigentes"
      texto="Consulta el avance de los pedidos registrados para llevar y delivery." />
    <Datos carga={carga}><div className="vigentes">
      <section className="panel contenido"><div className="division"><h2>Pedidos vigentes</h2>
        <Estado valor={pedidos.length + (pedidos.length === 1 ? ' pedido' : ' pedidos')} /></div>
        {!pedidos.length && <p className="sin-datos">No hay pedidos vigentes.</p>}
        {pedidos.map(p => <button key={p.id} className="vigente" aria-pressed={p.id === pedido?.id} onClick={() => setSeleccion(p.id)}>
          <div><strong>{folio(p.numero)}</strong><small>{identificar(p)}</small><Estado valor={p.canal} /></div>
          <div><span className="micro">Preparación</span><Estado valor={p.estado} /></div>
          <div><span className="micro">Pago</span><Estado valor={p.canal === 'DELIVERY' ? 'Pagado externamente' : 'Pagado'} color={p.canal === 'DELIVERY' ? 'violet' : 'green'} /></div>
        </button>)}
      </section>
      {pedido && <section className="panel contenido detalle-vigente"><h2>{folio(pedido.numero)}</h2><p>{identificar(pedido)}</p>
        {pedido.items.map(i => <div className="division" key={i.id}>
          <div><span className="micro">{i.estacion}</span><p><strong>{i.cantidad} × {i.plato}</strong></p></div>
          <Estado valor={i.estado} />
        </div>)}
        <p className="al-pie">El estado se actualiza conforme cocina completa cada ítem.</p>
      </section>}
    </div></Datos>
  </>
}

type Resumen = { corte: string; efectivo: string; pos: string; total: string; pagos: Pago[] }

export function Cierre() {
  const ctx = useContext(Contexto)
  const [revision, setRevision] = useState(0)
  const carga = useDatos<Resumen>('/caja/cierre?resumen=' + revision, false)
  const [confirmar, setConfirmar] = useState(false)
  const op = useOperacion()
  const resumen = carga?.datos
  return <>
    <Titulo area="Caja" titulo="Cierre de caja" texto="Revisa los pagos locales pendientes de cierre hasta la hora de corte."
      accion={resumen && <Estado valor={'Corte · ' + hora(resumen.corte)} />} />
    <Datos carga={carga}>{resumen && <>
      <Indicadores items={[
        { titulo: 'Efectivo', valor: monto(resumen.efectivo), nota: 'Pagos en efectivo' },
        { titulo: 'POS', valor: monto(resumen.pos), nota: 'Pagos confirmados con POS', tono: 'blue' },
        { titulo: 'Total local', valor: monto(resumen.total), nota: 'Salón y para llevar', tono: 'amber' },
      ]} />
      <Tabla encabezados={['Comprobante', 'Origen', 'Método', 'Hora', 'Importe']}
        filas={resumen.pagos.map(p => ({ id: p.id, celdas: [
          folio(p.numero, 'CP'), p.cuenta_id ? 'Cuenta ' + folio(p.cuenta_id, 'C') : 'Pedido ' + folio(p.pedido_numero ?? ''),
          textoEstado(p.metodo), hora(p.fecha_hora), monto(p.total),
        ] }))} vacio="No hay pagos pendientes hasta el corte." />
      <div className="acciones al-final cierre-acciones"><Boton onClick={() => setRevision(r => r + 1)}>Actualizar resumen</Boton>
        <Boton tono="primary" onClick={() => { op.setError(''); setConfirmar(true) }}>Confirmar cierre</Boton></div>
    </>}</Datos>
    {resumen && confirmar && <Dialogo titulo="Confirmar cierre de caja" cerrar={() => { if (!op.pendiente) setConfirmar(false) }}>
      <p>Se cerrarán {resumen.pagos.length} pagos por {monto(resumen.total)} hasta las {hora(resumen.corte)}.</p>
      <Mensaje texto={op.error} tono="error" /><div className="acciones al-final">
        <Boton disabled={op.pendiente} onClick={() => { setConfirmar(false); setRevision(r => r + 1) }}>Volver al resumen</Boton>
        <Boton tono="primary" disabled={op.pendiente || !!op.error} onClick={() => op.ejecutar(() => api<{ id: string }>('/caja/cierre', 'POST',
          { corte: resumen.corte, pagos: resumen.pagos.map(p => p.id) }), cierre => {
          ctx.enviarAviso('Cierre ' + folio(cierre.id, 'CC') + ' confirmado.')
          setConfirmar(false); setRevision(r => r + 1)
        })}>Registrar cierre</Boton></div>
    </Dialogo>}
  </>
}
