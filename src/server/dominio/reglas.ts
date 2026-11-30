export type Motivo = 'ENTRADA' | 'SESION' | 'PERMISO' | 'AUSENTE' | 'CONFLICTO' | 'OCUPADO'

export class ErrorRegla extends Error {
  readonly motivo: Motivo
  constructor(motivo: Motivo, mensaje: string) {
    super(mensaje)
    this.motivo = motivo
  }
}

export function requerir<T>(valor: T, motivo: Motivo, mensaje: string): asserts valor {
  if (!valor) throw new ErrorRegla(motivo, mensaje)
}

export const roles = ['MESERO', 'COCINERO', 'CAJERO', 'ADMINISTRADOR'] as const
export type Rol = typeof roles[number]
export type Actor = { usuarioId: string; pantallaId: string; rol: Rol }
export type Sesion = Actor & { id: string; nombre: string; ultimaActividad: Date | string }
