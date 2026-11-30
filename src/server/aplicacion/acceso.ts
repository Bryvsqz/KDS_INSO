import type { Rol, Sesion } from '../dominio/reglas.ts'

export const esperaBloqueoMs = 5 * 60_000
export const inactividadMs = 15 * 60_000
export const intentosAntesDeBloquear = 5

export type Identidad = { id: string; nombre: string; rol: Rol; activo: boolean }
type SesionAnterior = Pick<Sesion, 'id' | 'usuarioId' | 'pantallaId'>

export interface RegistroAcceso {
  pantalla(): Promise<{ fallos: number; bloqueadaHasta: Date | null }>
  identificar(): Promise<Identidad | undefined>
  fijarBloqueo(fallos: number, hasta: Date | null): Promise<void>
  auditarFallo(usuarioId: string | null, ahora: Date): Promise<void>
  finalizarAnteriores(ahora: Date): Promise<SesionAnterior[]>
  abrir(usuario: Identidad, ahora: Date): Promise<Sesion>
}

export type ResultadoAcceso =
  | { resultado: 'INGRESO'; sesion: Sesion; cerradas: string[] }
  | { resultado: 'BLOQUEADA' | 'RECHAZADO'; bloqueadaHasta: Date | null }

export async function iniciarSesion(registro: RegistroAcceso, ahora: Date): Promise<ResultadoAcceso> {
  const estado = await registro.pantalla()
  if (estado.bloqueadaHasta && estado.bloqueadaHasta > ahora)
    return { resultado: 'BLOQUEADA', bloqueadaHasta: estado.bloqueadaHasta }

  const usuario = await registro.identificar()
  if (!usuario?.activo) {
    const fallos = (estado.bloqueadaHasta ? 0 : estado.fallos) + 1
    const hasta = fallos >= intentosAntesDeBloquear ? new Date(ahora.getTime() + esperaBloqueoMs) : null
    await registro.fijarBloqueo(fallos, hasta)
    await registro.auditarFallo(usuario?.id ?? null, ahora)
    return { resultado: hasta ? 'BLOQUEADA' : 'RECHAZADO', bloqueadaHasta: hasta }
  }

  const anteriores = await registro.finalizarAnteriores(ahora)
  await registro.fijarBloqueo(0, null)
  const sesion = await registro.abrir(usuario, ahora)
  return { resultado: 'INGRESO', sesion, cerradas: anteriores.map(s => s.id) }
}
