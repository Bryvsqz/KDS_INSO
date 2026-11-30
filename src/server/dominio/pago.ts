import { requerir } from './reglas.ts'
import type { Rol } from './reglas.ts'

export type Metodo = 'POS' | 'EFECTIVO'
export type Cobro = { metodo: Metodo; recibido?: string; aprobado?: boolean }
export type CobroValidado = { metodo: Metodo; recibido: string | null; vuelto: string | null }

export function centimos(valor: string): number {
  const [entero, decimales = ''] = valor.split('.')
  return Number(entero) * 100 + Number(decimales.padEnd(2, '0'))
}

export function soles(importe: number): string {
  return (importe / 100).toFixed(2)
}

export function validarCobro(cobro: Cobro, total: string): CobroValidado {
  if (cobro.metodo === 'POS') {
    requerir(cobro.aprobado, 'ENTRADA', 'Confirma que el POS aprobó el pago.')
    return { metodo: 'POS', recibido: null, vuelto: null }
  }
  const recibido = cobro.recibido
  requerir(recibido && /^\d{1,10}(\.\d{1,2})?$/.test(recibido) && centimos(recibido) >= centimos(total),
    'ENTRADA', 'El efectivo recibido debe cubrir el total.')
  return { metodo: 'EFECTIVO', recibido: soles(centimos(recibido)), vuelto: soles(centimos(recibido) - centimos(total)) }
}

export function autorizarPagoSalon(rol: Rol, metodo: Metodo) {
  requerir(rol === (metodo === 'POS' ? 'MESERO' : 'CAJERO'), 'PERMISO', 'Tu rol no tiene acceso a esta operación.')
}
