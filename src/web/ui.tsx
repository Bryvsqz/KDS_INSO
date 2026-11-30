import { useEffect, useId, useRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

const estados: Record<string, [string, string]> = {
  LIBRE: ['Libre', 'gray'], CON_PEDIDO_EN_COCINA: ['Con pedido en cocina', 'blue'],
  PEDIDO_LISTO: ['Pedido listo', 'green'], ATENDIDA: ['Atendida', 'mint'],
  CUENTA_SOLICITADA: ['Cuenta solicitada', 'amber'],
  EN_COLA: ['En cola', 'blue'], PARCIALMENTE_LISTO: ['Parcialmente listo', 'amber'],
  LISTO: ['Listo', 'green'], SERVIDO: ['Servido', 'mint'], CANCELADO: ['Cancelado', 'red'],
  PENDIENTE: ['Pendiente', 'amber'], GENERADA: ['Generada', 'amber'], PAGADA: ['Pagada', 'green'],
  SALON: ['Salón', 'blue'], PARA_LLEVAR: ['Para llevar', 'amber'], DELIVERY: ['Delivery', 'violet'],
  MESERO: ['Mesero', 'gray'], COCINERO: ['Cocinero', 'gray'], CAJERO: ['Cajero', 'gray'],
  ADMINISTRADOR: ['Administrador', 'gray'], EFECTIVO: ['Efectivo', 'green'], POS: ['POS', 'blue'],
}
export const textoEstado = (valor: string) => estados[valor]?.[0] ?? valor
export const colorEstado = (valor: string) => estados[valor]?.[1] ?? 'gray'
export const monto = (valor: string | number) => 'S/ ' + Number(valor).toFixed(2)
export const folio = (numero: string | number, prefijo = 'P') => prefijo + '-' + String(numero).padStart(4, '0')
export const mesaNombre = (numero: number) => 'Mesa ' + String(numero).padStart(2, '0')
export const hora = (valor: string) => new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(valor))

export function Boton({ tono = 'plain', className = '', type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  tono?: 'primary' | 'plain' | 'subtle' | 'danger';
}) {
  return <button type={type} className={'boton ' + tono + ' ' + className} {...props} />
}

export function Estado({ valor, color }: { valor: string; color?: string }) {
  return <span className={'estado ' + (color ?? colorEstado(valor))}>{textoEstado(valor)}</span>
}

export function Logo() {
  return <span className="logo" aria-hidden="true"><i /><i /><i /></span>
}

export function Titulo({ area, titulo, texto, accion }: { area: string; titulo: string; texto?: string; accion?: ReactNode }) {
  return <section className="encabezado">
    <div><div className="micro">{area}</div><h1>{titulo}</h1>{texto && <p>{texto}</p>}</div>
    {accion && <div className="acciones">{accion}</div>}
  </section>
}

export function Tabla({ encabezados, filas, vacio = 'No hay registros.', amplia = false }: {
  encabezados: string[]; filas: { id: string; celdas: ReactNode[] }[]; vacio?: string; amplia?: boolean
}) {
  return <div className={'tabla ' + (amplia ? 'amplia' : '')}><table>
    <thead><tr>{encabezados.map(t => <th key={t} scope="col">{t}</th>)}</tr></thead>
    <tbody>{filas.length ? filas.map(f => <tr key={f.id}>{f.celdas.map((c, i) =>
      i ? <td key={i}>{c}</td> : <th key={i} scope="row">{c}</th>,
    )}</tr>) : <tr><td colSpan={encabezados.length} className="sin-datos">{vacio}</td></tr>}</tbody>
  </table></div>
}

export function Mensaje({ texto, tono = 'bien' }: { texto?: string; tono?: 'bien' | 'error' | 'aviso' }) {
  return texto && <p role={tono === 'error' ? 'alert' : 'status'} className={'mensaje ' + tono}>{texto}</p>
}

export function Datos({ carga, children }: { carga?: { datos?: unknown; error?: string }; children: ReactNode }) {
  return <>
    <Mensaje texto={carga?.error} tono="error" />
    {carga?.datos !== undefined ? children : !carga?.error && <p role="status" className="muted">Cargando…</p>}
  </>
}

export function Dialogo({ titulo, cerrar, children }: { titulo: string; cerrar?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialogo = ref.current
    dialogo?.showModal()
    return () => dialogo?.close()
  }, [])
  return <dialog ref={ref} aria-labelledby={id} onCancel={e => { e.preventDefault(); cerrar?.() }}>
    <header><h2 id={id}>{titulo}</h2>{cerrar && <Boton aria-label="Cerrar" onClick={cerrar}>×</Boton>}</header>
    {children}
  </dialog>
}

export function Indicadores({ items }: { items: { titulo: string; valor: ReactNode; nota?: string; tono?: string }[] }) {
  return <div className="indicadores">
    {items.map(i => <section key={i.titulo} className="panel indicador" data-tono={i.tono ?? 'green'}>
      <span>{i.titulo}</span><strong>{i.valor}</strong>{i.nota && <small>{i.nota}</small>}
    </section>)}
  </div>
}
