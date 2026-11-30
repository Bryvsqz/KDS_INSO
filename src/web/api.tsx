import { createContext, useContext, useEffect, useState } from 'react'

export type Rol = 'MESERO' | 'COCINERO' | 'CAJERO' | 'ADMINISTRADOR'
export type Sesion = { usuarioId: string; nombre: string; rol: Rol; ultimaActividad: string }
export type Mesa = { id: string; numero: number; capacidad: number; estado: string; cuenta_id?: string | null }
export type Plato = { id: string; nombre: string; precio: string; categoria: string; estacion: string | null;
  estacion_id: string | null; disponible: boolean; admisible: boolean; estacion_activa: boolean }
export type Item = { id: string; plato: string; estacion: string; cantidad: number; estado: string; precio: string }
export type Comanda = { id: string; numero: string; estado: string; hora_envio: string; items: Item[] }
export type Cocina = { id: string; pedido_id: string; numero: string; plato: string; cantidad: number; canal: string; mesa: number | null; codigo_app: string | null; alias_cliente: string | null; hora_envio: string; empacar: boolean }
export type Estacion = { id: string; nombre: string }
export type LineaCuenta = { numero: string; plato: string; cantidad: number; precio: string; subtotal: string }
export type Cuenta = { id: string; mesa: number; total: string; hora_generacion: string; estado: string; items: LineaCuenta[]; comprobante?: string }
export type Pago = { id: string; numero: string; pedido_numero: string | null; cuenta_id: string | null; metodo: 'POS' | 'EFECTIVO'; total: string; fecha_hora: string }
export type Comprobante = Pago & { monto_recibido: string | null; vuelto: string | null; items: LineaCuenta[] }

export class ErrorApi extends Error {
  readonly estado: number
  readonly datos: { bloqueadaHasta?: string }

  constructor(estado: number, datos: { mensaje?: string; bloqueadaHasta?: string }) {
    super(datos.mensaje ?? 'No se pudo completar la operación.')
    this.estado = estado
    this.datos = datos
  }
}

export async function api<T>(ruta: string, metodo = 'GET', body?: unknown, signal?: AbortSignal, referencia?: string): Promise<T> {
  const headers = new Headers()
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  if (referencia) headers.set('Idempotency-Key', referencia)
  const res = await fetch('/api' + ruta, {
    method: metodo, signal, credentials: 'same-origin',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const datos = await res.json()
  if (!res.ok) throw new ErrorApi(res.status, datos)
  return datos
}

export const Contexto = createContext({
  revision: 0, refrescar: () => {}, enviarAviso: (_texto: string) => {},
  usuarioId: '',
  borrador: (_activo: boolean) => {}, abandonar: (_bloqueado: boolean) => {}, terminar: () => {},
})

export function useDatos<T>(ruta: string | null, enVivo = true) {
  const contexto = useContext(Contexto)
  const revision = enVivo ? contexto.revision : 0
  const [carga, setCarga] = useState<{ ruta: string; datos?: T; error?: string }>()
  useEffect(() => {
    if (!ruta) return
    const control = new AbortController()
    api<T>(ruta, 'GET', undefined, control.signal).then(
      datos => setCarga({ ruta, datos }),
      error => {
        if (control.signal.aborted) return
        if (error instanceof ErrorApi && error.estado === 401) contexto.terminar()
        else setCarga(antes => ({ ruta, datos: antes?.ruta === ruta ? antes.datos : undefined, error: error.message }))
      },
    )
    return () => control.abort()
  }, [ruta, revision, contexto.terminar])
  return carga?.ruta === ruta ? carga : undefined
}

export function useOperacion() {
  const [error, setError] = useState('')
  const [pendiente, setPendiente] = useState(false)
  const ctx = useContext(Contexto)
  async function ejecutar<T>(accion: () => Promise<T>, listo?: (resultado: T) => void) {
    setError('')
    setPendiente(true)
    try {
      const resultado = await accion()
      listo?.(resultado)
      ctx.refrescar()
    } catch (error) {
      if (error instanceof ErrorApi && error.estado === 401) ctx.terminar()
      else {
        setError(error instanceof Error ? error.message : 'No se pudo completar la operación.')
        ctx.refrescar()
      }
    } finally {
      setPendiente(false)
    }
  }
  return { error, pendiente, ejecutar, setError }
}
