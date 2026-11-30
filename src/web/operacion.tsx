import { useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { api, Contexto, useDatos, useOperacion } from './api.tsx'
import type { Comanda, Comprobante, Cuenta, Mesa, Plato } from './api.tsx'
import { Boton, Datos, Dialogo, Estado, folio, hora, Mensaje, mesaNombre, monto, Tabla, Titulo } from './ui.tsx'

export function Mesas({ ir }: { ir: (ruta: string) => void }) {
  const carga = useDatos<Mesa[]>('/mesas')
  return <>
    <Titulo area="Salón" titulo="Mesas del salón" texto="Selecciona una mesa para consultar su atención o registrar un pedido." />
    <div className="filtros leyenda">{['LIBRE', 'CON_PEDIDO_EN_COCINA', 'PEDIDO_LISTO', 'ATENDIDA', 'CUENTA_SOLICITADA'].map(v =>
      <Estado key={v} valor={v} />,
    )}</div>
    <Datos carga={carga}>
      {!carga?.datos?.length && <p className="panel sin-datos">No hay mesas activas.</p>}
      <div className="mesas">{carga?.datos?.map(m => <button className="panel mesa" key={m.id}
        data-estado={m.estado} onClick={() => ir('/mesas/' + m.id + (m.estado === 'LIBRE' ? '/nueva' : ''))}>
        <div><strong>{mesaNombre(m.numero)}</strong><small>{m.capacidad} personas</small></div>
        <Estado valor={m.estado} />
      </button>)}</div>
    </Datos>
  </>
}

export function Preparacion({ id, ir }: { id: string; ir: (ruta: string) => void }) {
  const carga = useDatos<{ mesa: Mesa; comandas: Comanda[] }>('/mesas/' + id + '/preparacion')
  const [seleccion, setSeleccion] = useState('')
  const [editar, setEditar] = useState<{ id: string; plato: string; cantidad: number }>()
  const [cancelar, setCancelar] = useState<{ id: string; plato: string }>()
  const op = useOperacion()
  const datos = carga?.datos
  const comanda = datos?.comandas.find(p => p.id === seleccion) ?? datos?.comandas[0]
  return <>
    <Titulo area="Salón" titulo={datos ? mesaNombre(datos.mesa.numero) + ' · Preparación' : 'Preparación'}
      texto="Atención actual / Salón"
      accion={<Boton onClick={() => ir('/mesas')}>← Mesas</Boton>} />
    <Datos carga={carga}>
      {datos && <>
        <Mensaje texto={op.error} tono="error" />
        <div className="preparacion">
          <aside className="panel contenido lista-preparacion"><h2>Pedidos de la atención</h2>
            {datos.comandas.length === 0 && <p>Aún no hay pedidos activos.</p>}
            {datos.comandas.map(p => <button className="selector-pedido" key={p.id} aria-pressed={p.id === comanda?.id}
              onClick={() => setSeleccion(p.id)}><span className="division"><strong>{folio(p.numero)}</strong><small>{hora(p.hora_envio)}</small></span>
                <Estado valor={p.estado} /></button>)}
            {datos.mesa.estado !== 'CUENTA_SOLICITADA' && <Boton className="ancho al-pie" onClick={() => ir('/mesas/' + id + '/nueva')}>+ Nueva comanda</Boton>}
          </aside>
          <section className="panel contenido detalle-preparacion">
            {comanda && <>
            <h2>Pedido {folio(comanda.numero)}</h2><Estado valor={comanda.estado} />
            <Tabla encabezados={['Ítem', 'Cant.', 'Estación', 'Estado', 'Cantidad', 'Acción']}
              filas={comanda.items.map(i => ({ id: i.id, celdas: [
                i.plato, i.cantidad, i.estacion, <Estado valor={i.estado} />,
                i.estado === 'PENDIENTE' && <Boton onClick={() => { op.setError(''); setEditar(i) }}>Modificar</Boton>,
                i.estado === 'PENDIENTE' && <Boton onClick={() => { op.setError(''); setCancelar(i) }}>Cancelar</Boton>,
              ] }))} />
            {comanda.estado === 'LISTO' && <div className="acciones al-final"><Boton tono="primary" disabled={op.pendiente}
              onClick={() => op.ejecutar(() => api('/pedidos/' + comanda.id + '/servir', 'POST'))}>Marcar como servido</Boton></div>}
            </>}
            <div className="division al-pie">
              <Estado valor={datos.mesa.estado} />
              {datos.mesa.cuenta_id ? <Boton tono="primary" onClick={() => ir('/cuentas/' + datos.mesa.cuenta_id)}>Ver cuenta</Boton>
                : <Boton tono="primary" disabled={op.pendiente || datos.mesa.estado !== 'ATENDIDA'}
                  onClick={() => op.ejecutar(() => api<{ id: string }>('/mesas/' + id + '/cuentas', 'POST'), c => ir('/cuentas/' + c.id))}>
                  Generar cuenta
                </Boton>}
            </div>
          </section>
        </div>
      </>}
    </Datos>
    {editar && <Dialogo titulo="Modificar cantidad" cerrar={() => { if (!op.pendiente) setEditar(undefined) }}>
      <form onSubmit={e => { e.preventDefault(); void op.ejecutar(() => api('/items/' + editar.id, 'PATCH', { cantidad: editar.cantidad }), () => setEditar(undefined)) }}>
        <p>{editar.plato}</p><label>Cantidad<input type="number" min="1" max="999" required
          value={editar.cantidad || ''} onChange={e => setEditar({ ...editar, cantidad: Number(e.target.value) })} /></label>
        <Mensaje texto={op.error} tono="error" /><div className="acciones al-final"><Boton tono="primary" type="submit" disabled={op.pendiente}>Guardar cambios</Boton></div>
      </form>
    </Dialogo>}
    {cancelar && <Dialogo titulo="Cancelar ítem" cerrar={() => { if (!op.pendiente) setCancelar(undefined) }}>
      <p>¿Cancelar {cancelar.plato}?</p><Mensaje texto={op.error} tono="error" />
      <div className="acciones al-final"><Boton onClick={() => setCancelar(undefined)} disabled={op.pendiente}>Volver</Boton>
        <Boton tono="danger" disabled={op.pendiente}
          onClick={() => op.ejecutar(() => api('/items/' + cancelar.id, 'PATCH', { cancelar: true }), () => setCancelar(undefined))}>
          Confirmar cancelación</Boton></div>
    </Dialogo>}
  </>
}

type Cobro = { metodo: 'POS'; aprobado: true } | { metodo: 'EFECTIVO'; recibido: string }
type Reserva = { referencia: string; total: string; respaldo: string; cobro?: Cobro }

function recuperarIntento(clave: string): Reserva | undefined {
  const guardado = sessionStorage.getItem(clave)
  if (!guardado) return
  try {
    const reserva = JSON.parse(guardado) as Reserva
    if (reserva.referencia && reserva.respaldo && reserva.cobro) return reserva
  } catch {
    sessionStorage.removeItem(clave)
  }
}

export function FormularioPago({ total, metodos, onSubmit, cancelar, error, pendiente }: {
  total: string; metodos: Cobro['metodo'][]; onSubmit: (c: Cobro) => void;
  cancelar: () => void; error: string; pendiente: boolean;
}) {
  const [metodo, elegir] = useState(metodos[0])
  const [recibido, setRecibido] = useState('')
  const [aprobado, setAprobado] = useState(false)
  const suficiente = /^\d{1,10}(\.\d{1,2})?$/.test(recibido) && Number(recibido) >= Number(total)
  return <form onSubmit={e => { e.preventDefault(); onSubmit(metodo === 'POS' ? { metodo, aprobado: true } : { metodo, recibido }) }}>
    <div className="filtros">{metodos.map(m => <Boton key={m} aria-pressed={m === metodo} tono={m === metodo ? 'primary' : 'plain'} onClick={() => elegir(m)}>{m === 'POS' ? 'POS' : 'Efectivo'}</Boton>)}</div>
    <div className="division"><strong>Total por cobrar</strong><strong className="total">{monto(total)}</strong></div>
    {metodo === 'POS' ? <label className="check"><input type="checkbox" checked={aprobado}
      onChange={e => setAprobado(e.target.checked)} /> El POS aprobó el pago.</label>
      : <><label>Efectivo recibido<input required inputMode="decimal" placeholder="0.00" value={recibido}
        onChange={e => setRecibido(e.target.value.replace(',', '.'))} /></label>
        <div className="division"><span>Vuelto</span><strong>{suficiente ? monto(Number(recibido) - Number(total)) : '—'}</strong></div></>}
    <Mensaje tono="error" texto={error} />
    <div className="acciones al-final"><Boton onClick={cancelar} disabled={pendiente}>Volver</Boton>
      <Boton type="submit" tono="primary" disabled={pendiente || (metodo === 'POS' ? !aprobado : !suficiente)}>Confirmar pago</Boton></div>
  </form>
}

export function VerComprobante({ dato, terminar }: { dato: Comprobante; terminar: () => void }) {
  return <Dialogo titulo="Comprobante de pago" cerrar={terminar}>
    <p><strong>{folio(dato.numero, 'CP')}</strong> · {hora(dato.fecha_hora)} · {dato.metodo === 'EFECTIVO' ? 'Efectivo' : 'POS'}</p>
    <Tabla encabezados={['Pedido', 'Plato', 'Cant.', 'Importe']} filas={dato.items.map((i, idx) => ({
      id: String(idx), celdas: [folio(i.numero), i.plato, i.cantidad, monto(i.subtotal)],
    }))} />
    <div className="division"><span>Total</span><strong className="total">{monto(dato.total)}</strong></div>
    {dato.vuelto !== null && <div className="division"><span>Vuelto</span><strong>{monto(dato.vuelto)}</strong></div>}
    <div className="acciones al-final"><Boton tono="primary" onClick={terminar}>Finalizar</Boton></div>
  </Dialogo>
}

export function CuentaMesa({ id, caja, ir }: { id: string; caja: boolean; ir: (ruta: string) => void }) {
  const carga = useDatos<Cuenta>('/cuentas/' + id)
  const [pagando, setPagando] = useState(false)
  const [comprobante, setComprobante] = useState<Comprobante>()
  const op = useOperacion()
  const cuenta = carga?.datos
  return <>
    <Titulo area={caja ? 'Caja' : 'Salón'} titulo="Cuenta de mesa"
      texto={cuenta && mesaNombre(cuenta.mesa) + ' · Cuenta ' + folio(cuenta.id, 'C')}
      accion={<Boton onClick={() => ir(caja ? '/cuentas' : '/mesas')}>← {caja ? 'Cuentas de salón' : 'Mesas'}</Boton>} />
    <Datos carga={carga}>{cuenta && <div className="dos-paneles cuenta">
      <section className="panel contenido"><div className="division"><h2>Consumo consolidado</h2><Estado valor={cuenta.estado} /></div>
        <Tabla encabezados={['Plato', 'Cantidad', 'Precio unitario', 'Subtotal']} filas={cuenta.items.map((i, idx) => ({
          id: String(idx), celdas: [i.plato, i.cantidad, monto(i.precio), monto(i.subtotal)],
        }))} /></section>
      <section className="panel contenido resumen-cuenta"><span className="micro">Resumen</span>
        <h2>Total de la cuenta</h2><strong className="total">{monto(cuenta.total)}</strong>
        {cuenta.estado === 'GENERADA' ? <>
          <div className="instruccion-pago"><h2>{caja ? 'Pago en efectivo' : 'Pago con POS'}</h2>
            <p>{caja ? 'Ingresa el monto recibido para calcular el vuelto.' : 'Usa el POS externo. Confirma aquí cuando el pago haya sido aprobado.'}</p></div>
          <Boton className="ancho" tono="primary" onClick={() => { op.setError(''); setPagando(true) }}>
            {caja ? 'Registrar pago en efectivo' : 'Confirmar pago con POS'}</Boton>
          {!caja && <Mensaje texto="Para efectivo, el cobro lo registra Caja." />}
        </>
          : cuenta.comprobante && <p>Comprobante {folio(cuenta.comprobante, 'CP')}</p>}
      </section>
    </div>}</Datos>
    {pagando && cuenta && <Dialogo titulo={caja ? 'Registrar efectivo' : 'Confirmar pago con POS'} cerrar={() => { if (!op.pendiente) setPagando(false) }}>
      <FormularioPago total={cuenta.total} metodos={[caja ? 'EFECTIVO' : 'POS']} error={op.error} pendiente={op.pendiente}
        cancelar={() => setPagando(false)} onSubmit={c => op.ejecutar(() => api<Comprobante>('/cuentas/' + id + '/pagos', 'POST', c),
          resultado => { setPagando(false); setComprobante(resultado) })} />
    </Dialogo>}
    {comprobante && <VerComprobante dato={comprobante} terminar={() => ir(caja ? '/cuentas' : '/mesas')} />}
  </>
}

export function NuevoPedido({ mesaId, ir }: { mesaId?: string; ir: (ruta: string, forzar?: boolean) => void }) {
  const datos = useDatos<Plato[]>('/carta')
  const mesaActual = useDatos<{ mesa: Mesa }>(mesaId ? '/mesas/' + mesaId + '/preparacion' : null)
  const cobroActivo = useDatos<Reserva | null>(mesaId ? null : '/caja/reservas', false)
  const { borrador, abandonar, enviarAviso, usuarioId } = useContext(Contexto)
  const claveCobro = 'kds-cobro-confirmado-' + usuarioId
  const [seleccion, setSeleccion] = useState<Record<string, { plato: Plato; cantidad: number }>>({})
  const [filtro, filtrar] = useState('Todos')
  const [canal, setCanal] = useState<'PARA_LLEVAR' | 'DELIVERY'>('PARA_LLEVAR')
  const [alias, setAlias] = useState('')
  const [codigo, setCodigo] = useState('')
  const [plataforma, setPlataforma] = useState('')
  const [reserva, setReserva] = useState<Reserva | undefined>(() => mesaId ? undefined : recuperarIntento(claveCobro))
  const [comprobante, setComprobante] = useState<Comprobante>()
  const [confirmarEntrega, setConfirmarEntrega] = useState(false)
  const envio = useRef<{ solicitud: string; referencia: string } | null>(null)
  const op = useOperacion()
  const platos = datos?.datos ?? []
  const detalle = Object.values(seleccion).filter(s => s.cantidad > 0).map(s => ({
    cantidad: s.cantidad,
    plato: platos.find(p => p.id === s.plato.id) ?? { ...s.plato, admisible: false },
  }))
  const lineas = detalle.map(({ plato, cantidad }) => ({
    platoId: plato.id, cantidad, estacionId: plato.estacion_id ?? undefined, precio: plato.precio,
  }))
  const total = (detalle.reduce((s, { plato, cantidad }) => s + Math.round(Number(plato.precio) * 100) * cantidad, 0) / 100).toFixed(2)
  const tieneBorrador = detalle.length > 0 || !!(alias || codigo || plataforma)
  const valido = detalle.length > 0 && detalle.every(s => s.plato.admisible)
  const mesaDisponible = mesaActual?.datos?.mesa && mesaActual.datos.mesa.estado !== 'CUENTA_SOLICITADA'
  const datosCajaValidos = canal === 'PARA_LLEVAR' ? alias.trim() : plataforma.trim() && codigo.trim()
  const listo = valido && Boolean(mesaId ? mesaDisponible : datosCajaValidos)
  useEffect(() => { borrador(tieneBorrador); return () => borrador(false) }, [tieneBorrador, borrador])
  useEffect(() => { abandonar(Boolean(reserva)); return () => abandonar(false) }, [reserva, abandonar])
  useEffect(() => {
    const activa = cobroActivo?.datos
    if (activa) setReserva(previa => previa?.referencia === activa.referencia && previa.cobro ? previa : activa)
  }, [cobroActivo?.datos])
  function cantidad(plato: Plato, cambio: number) {
    setSeleccion(antes => ({
      ...antes, [plato.id]: { plato, cantidad: Math.max(0, Math.min(999, (antes[plato.id]?.cantidad ?? 0) + cambio)) },
    }))
  }
  function descartar() {
    envio.current = null
    setSeleccion({})
    setAlias('')
    setCodigo('')
    setPlataforma('')
    op.setError('')
  }
  function enviar() {
    if (mesaId) {
      const solicitud = JSON.stringify(lineas)
      if (envio.current?.solicitud !== solicitud) envio.current = { solicitud, referencia: crypto.randomUUID() }
      const referencia = envio.current.referencia
      return op.ejecutar(() => api<{ numero: string }>('/mesas/' + mesaId + '/pedidos', 'POST', { lineas }, undefined, referencia),
        pedido => { enviarAviso(folio(pedido.numero) + ' enviado a cocina.'); ir('/mesas/' + mesaId, true) })
    }
    if (canal === 'DELIVERY') setConfirmarEntrega(true)
    else void op.ejecutar(() => api<Reserva>('/caja/reservas', 'POST', { alias, lineas, total }), setReserva)
  }
  function cancelarPago() {
    if (!reserva || reserva.cobro || op.pendiente) return
    void op.ejecutar(() => api('/caja/reservas/' + reserva.referencia, 'DELETE'), () => setReserva(undefined))
  }
  function registrarCobro(cobro: Cobro) {
    if (!reserva || op.pendiente) return
    const confirmada = { ...reserva, cobro }
    sessionStorage.setItem(claveCobro, JSON.stringify(confirmada))
    setReserva(confirmada)
    const ruta = '/caja/reservas/' + confirmada.referencia
    void op.ejecutar(async () => {
      if (reserva.cobro) {
        const registrado = await api<Comprobante | null>(ruta + '/pago')
        if (registrado) return registrado
      }
      return api<Comprobante>(ruta + '/pagos', 'POST', { ...cobro, respaldo: confirmada.respaldo })
    }, resultado => {
      sessionStorage.removeItem(claveCobro)
      setReserva(undefined)
      descartar()
      setComprobante(resultado)
    })
  }
  const entradas: ReactNode = canal === 'PARA_LLEVAR' ?
    <label>Alias para la entrega<input value={alias} onChange={e => setAlias(e.target.value)} placeholder="Ej. Camila" maxLength={120} /></label>
    : <><label>Plataforma<input value={plataforma} onChange={e => setPlataforma(e.target.value)} maxLength={120} /></label>
      <label>Código de pedido<input value={codigo} onChange={e => setCodigo(e.target.value)} maxLength={120} /></label></>
  return <>
    <Titulo area={mesaId ? 'Salón' : 'Caja'} titulo={mesaId ? 'Nueva comanda de salón' : 'Nuevo pedido de caja'}
      texto={mesaId ? (mesaActual?.datos ? mesaNombre(mesaActual.datos.mesa.numero) + ' · ' + (mesaActual.datos.mesa.estado === 'LIBRE' ? 'Nueva atención' : 'Atención en curso') : 'Selecciona los platos de la carta.')
        : 'Elige el canal, identifica el pedido y agrega platos de la carta.'}
      accion={mesaId && <Boton onClick={() => ir('/mesas/' + mesaId)}>← Preparación</Boton>} />
    {!mesaId && <section className="panel barra-pedido">
      <div className="filtros">{(['PARA_LLEVAR', 'DELIVERY'] as const).map((c, i) => <Boton key={c}
        tono={c === canal ? 'primary' : 'plain'} aria-pressed={c === canal} onClick={() => setCanal(c)}>{i ? 'Delivery' : 'Para llevar'}</Boton>)}</div>{entradas}
    </section>}
    <Mensaje texto={mesaActual?.error} tono="error" />
    <Datos carga={datos}><div className="dos-paneles pedido">
      <article className="panel contenido"><h2>Carta</h2><div className="filtros">
        {['Todos', ...new Set(platos.map(p => p.categoria))].map(t => <Boton key={t} tono={filtro === t ? 'primary' : 'plain'}
          aria-pressed={filtro === t} onClick={() => filtrar(t)}>{t}</Boton>)}
      </div>
        <div className="platos">{platos.filter(p => filtro === 'Todos' || p.categoria === filtro).map(p =>
          <button className="plato" disabled={!p.admisible || op.pendiente || !!reserva} key={p.id} onClick={() => cantidad(p, 1)}>
            <span className="micro">{p.categoria}</span><span>{p.nombre}</span><strong>{monto(p.precio)}</strong>
            <Estado valor={p.admisible ? 'Disponible' : !p.disponible ? 'No disponible' : 'Sin estación activa'}
              color={p.admisible ? 'green' : !p.disponible ? 'red' : 'amber'} />
          </button>)}</div>
        {!platos.length && <p className="sin-datos">Aún no hay platos en la carta.</p>}
      </article>
      <article className="panel contenido detalle-pedido">
        <div className="division"><h2>Detalle del pedido</h2><Estado valor={String(lineas.reduce((n, l) => n + l.cantidad, 0)) + ' ítems'} /></div>
        {detalle.length === 0 && <div className="sin-datos"><h3>Aún no hay platos</h3><p>Agrega platos de la carta para empezar.</p></div>}
        {detalle.map(({ plato: p, cantidad: unidades }) => <div className="linea-carta" key={p.id}><div><strong>{p.nombre}</strong>
          <small>{p.categoria} · {monto(p.precio)} c/u{p.admisible ? '' : ' · No disponible'}</small></div>
          <div className="contador"><Boton aria-label={'Quitar ' + p.nombre} onClick={() => cantidad(p, -1)}>−</Boton>
            <span>{unidades}</span><Boton aria-label={'Añadir ' + p.nombre} disabled={!p.admisible} onClick={() => cantidad(p, 1)}>+</Boton></div>
          <strong>{monto(Number(p.precio) * unidades)}</strong></div>)}
        <div className="pie-pedido">
          <Mensaje texto={op.error || (tieneBorrador && !valido && detalle.length ? 'Revisa la disponibilidad de los platos seleccionados.' : '')} tono="error" />
          {valido && !op.error && <Mensaje texto="Revisa el pedido antes de confirmarlo." />}
          <div className="division"><strong>Total</strong><strong className="total">{monto(total)}</strong></div>
          <div className="acciones"><Boton disabled={op.pendiente} onClick={() => { if (!tieneBorrador || window.confirm('¿Descartar el pedido en curso?')) descartar() }}>Descartar</Boton>
            <Boton tono="primary" className="ancho" disabled={!listo || op.pendiente || !!reserva} onClick={enviar}>
              {mesaId ? 'Enviar a cocina' : canal === 'DELIVERY' ? 'Registrar delivery' : 'Continuar al cobro'}</Boton></div>
        </div>
      </article>
    </div></Datos>
    {reserva && !reserva.cobro && <Dialogo titulo="Cobrar pedido para llevar" cerrar={cancelarPago}>
      <FormularioPago total={reserva.total} metodos={['EFECTIVO', 'POS']} error={op.error} pendiente={op.pendiente}
        cancelar={cancelarPago} onSubmit={registrarCobro} /></Dialogo>}
    {reserva?.cobro && <Dialogo titulo="Registro del cobro confirmado">
      <p>El cobro de {monto(reserva.total)} ya se confirmó en esta pantalla. Si se interrumpió el registro, puedes reanudarlo aquí.</p>
      <Mensaje texto={op.error} tono="error" />
      <div className="acciones al-final"><Boton tono="primary" disabled={op.pendiente}
        onClick={() => { if (reserva.cobro) registrarCobro(reserva.cobro) }}>
        {op.pendiente ? 'Registrando…' : 'Reanudar registro'}
      </Boton></div>
    </Dialogo>}
    {confirmarEntrega && <Dialogo titulo="Registrar pedido de delivery" cerrar={() => { if (!op.pendiente) setConfirmarEntrega(false) }}>
      <p>Confirma que el pedido {codigo} ya se pagó en {plataforma}.</p><Mensaje texto={op.error} tono="error" />
      <div className="acciones al-final"><Boton onClick={() => setConfirmarEntrega(false)} disabled={op.pendiente}>Volver</Boton>
        <Boton tono="primary" disabled={op.pendiente} onClick={() => op.ejecutar(() => api<{ numero: string }>('/caja/delivery', 'POST',
          { plataforma, codigo, lineas, total, pagado: true }), pedido => {
          descartar(); setConfirmarEntrega(false); enviarAviso(folio(pedido.numero) + ' enviado a cocina.'); ir('/vigentes', true)
        })}>Confirmar y enviar</Boton></div></Dialogo>}
    {comprobante && <VerComprobante dato={comprobante} terminar={() => ir('/vigentes', true)} />}
  </>
}
