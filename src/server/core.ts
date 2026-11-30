import type { Actor, Rol } from './dominio/reglas.ts'
import { requerir as exigir } from './dominio/reglas.ts'
export { roles } from './dominio/reglas.ts'
export type { Rol, Sesion } from './dominio/reglas.ts'
export { centimos, soles } from './dominio/pago.ts'
export { exigir }

export interface Datos {
  consultar<T extends object = Record<string, unknown>>(sql: string, valores?: unknown[]): Promise<T[]>
}

export interface Base extends Datos {
  transaccion<T>(trabajo: (datos: Datos) => Promise<T>): Promise<T>
}

export interface Conexion {
  base: Base
  cerrar(): Promise<void>
  migrar<T>(trabajo: (datos: Datos & { ejecutar(sql: string): Promise<void> }) => Promise<T>): Promise<T>
}

export function auditar(datos: Datos, sesion: Pick<Actor, 'usuarioId' | 'pantallaId'>, accion: string, resultado = 'OK') {
  return datos.consultar(
    'INSERT INTO kds.registro_auditoria(usuario_id,pantalla_id,fecha_hora,accion,resultado) VALUES ($1,$2,now(),$3,$4)',
    [sesion.usuarioId, sesion.pantallaId, accion, resultado],
  )
}

export function permitir(sesion: Actor, ...permitidos: Rol[]) {
  exigir(permitidos.includes(sesion.rol), 'PERMISO', 'Tu rol no tiene acceso a esta operación.')
}
