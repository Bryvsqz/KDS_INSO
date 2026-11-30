import { autorizarPagoSalon, validarCobro } from '../dominio/pago.ts'
import type { Cobro, CobroValidado, Metodo } from '../dominio/pago.ts'
import { requerir } from '../dominio/reglas.ts'
import type { Actor } from '../dominio/reglas.ts'

export interface RegistroPagoSalon<Comprobante> {
  pagoAnterior(cuentaId: string): Promise<{ id: string; metodo: Metodo } | undefined>
  cuentaPendiente(cuentaId: string): Promise<{ total: string; atencionId: string } | undefined>
  guardarPago(actor: Actor, cuentaId: string, cobro: CobroValidado, total: string): Promise<string>
  cerrarAtencion(cuentaId: string, atencionId: string): Promise<void>
  comprobante(pagoId: string): Promise<Comprobante>
}

export async function pagarCuenta<Comprobante>(registro: RegistroPagoSalon<Comprobante>, entrada: {
  actor: Actor; cuentaId: string; cobro: Cobro
}) {
  autorizarPagoSalon(entrada.actor.rol, entrada.cobro.metodo)
  const existente = await registro.pagoAnterior(entrada.cuentaId)
  if (existente) {
    requerir(existente.metodo === entrada.cobro.metodo, 'CONFLICTO', 'La cuenta ya fue pagada por otro método.')
    return registro.comprobante(existente.id)
  }
  const cuenta = await registro.cuentaPendiente(entrada.cuentaId)
  requerir(cuenta, 'AUSENTE', 'No se encontró una cuenta pendiente.')
  const cobro = validarCobro(entrada.cobro, cuenta.total)
  const pago = await registro.guardarPago(entrada.actor, entrada.cuentaId, cobro, cuenta.total)
  await registro.cerrarAtencion(entrada.cuentaId, cuenta.atencionId)
  return registro.comprobante(pago)
}
