import { confirmarCarta, validarLineas } from '../dominio/pedido.ts'
import type { Linea, LineaValidada, PlatoDisponible } from '../dominio/pedido.ts'
import { requerir } from '../dominio/reglas.ts'
import type { Actor } from '../dominio/reglas.ts'

export interface ComandaRegistrada {
  id: string
  numero: string
  canal: string
  estado: string
  atencion_salon_id: string | null
}

interface ReferenciaComanda {
  usuarioId: string
  mesaId: string
  referencia: string
  lineas: readonly Linea[]
}

export interface RegistroComandas {
  previa(solicitud: ReferenciaComanda): Promise<{ coincide: boolean; comanda: ComandaRegistrada } | undefined>
  estadoMesa(mesaId: string): Promise<string | undefined>
  platos(ids: string[]): Promise<PlatoDisponible[]>
  abrirAtencion(mesaId: string): Promise<string>
  guardar(atencionId: string, lineas: LineaValidada[]): Promise<ComandaRegistrada>
  actualizarMesa(atencionId: string): Promise<void>
  registrarReferencia(solicitud: ReferenciaComanda, pedidoId: string): Promise<void>
  auditar(actor: Actor, numero: string): Promise<void>
}

export async function registrarComanda(registro: RegistroComandas, entrada: {
  actor: Actor; mesaId: string; lineas: Linea[]; referencia?: string
}) {
  requerir(entrada.actor.rol === 'MESERO', 'PERMISO', 'Tu rol no puede registrar comandas de salón.')
  validarLineas(entrada.lineas)
  const solicitud = entrada.referencia ? {
    referencia: entrada.referencia, usuarioId: entrada.actor.usuarioId, mesaId: entrada.mesaId,
    lineas: [...entrada.lineas].sort((a, b) => a.platoId.localeCompare(b.platoId)),
  } : undefined
  if (solicitud) {
    const previa = await registro.previa(solicitud)
    if (previa) {
      requerir(previa.coincide, 'CONFLICTO', 'La referencia ya está asociada a otra comanda.')
      return previa.comanda
    }
  }

  const estado = await registro.estadoMesa(entrada.mesaId)
  requerir(estado, 'AUSENTE', 'La mesa no está activa.')
  requerir(estado !== 'CUENTA_SOLICITADA', 'CONFLICTO', 'La mesa tiene una cuenta pendiente.')
  const platos = await registro.platos(entrada.lineas.map(linea => linea.platoId))
  const lineas = confirmarCarta(entrada.lineas, platos)
  const atencion = await registro.abrirAtencion(entrada.mesaId)
  const pedido = await registro.guardar(atencion, lineas)
  if (solicitud) await registro.registrarReferencia(solicitud, pedido.id)
  await registro.actualizarMesa(atencion)
  await registro.auditar(entrada.actor, pedido.numero)
  return pedido
}
