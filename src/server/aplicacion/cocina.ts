import { requerir } from '../dominio/reglas.ts'
import type { Actor } from '../dominio/reglas.ts'

export interface RegistroCocina {
  item(): Promise<{ pendiente: boolean; requiereEmpaque: boolean } | undefined>
  completar(): Promise<string>
}

export async function marcarItemListo(registro: RegistroCocina, actor: Actor, empacado: boolean) {
  requerir(actor.rol === 'COCINERO', 'PERMISO', 'Tu rol no puede actualizar la cola de cocina.')
  const item = await registro.item()
  requerir(item?.pendiente, 'CONFLICTO', 'La cola cambió. El ítem ya no está pendiente.')
  requerir(!item.requiereEmpaque || empacado, 'CONFLICTO', 'Empaca el pedido antes de marcar el último ítem como listo.')
  return { estado: await registro.completar() }
}
