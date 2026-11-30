import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { WebSocket } from 'ws'
import type { Base } from '../../src/server/core.ts'
import { ensamblarKds } from '../../src/server/ensamblar.ts'
import { servidorKds } from '../../src/server/http.ts'

export class Cliente {
  readonly origen: string
  readonly cookies = new Map<string, string>()
  constructor(origen: string) { this.origen = origen }
  get cookie() { return Array.from(this.cookies.values()).join('; ') }

  async solicitar<T>(ruta: string, metodo = 'GET', datos?: unknown, referencia?: string) {
    const headers: Record<string, string> = { Origin: this.origen, Cookie: this.cookie, 'Content-Type': 'application/json' }
    if (referencia) headers['Idempotency-Key'] = referencia
    const res = await fetch(this.origen + '/api' + ruta, {
      method: metodo, headers, signal: AbortSignal.timeout(6000),
      body: datos === undefined ? undefined : JSON.stringify(datos),
    })
    for (const cookie of res.headers.getSetCookie()) {
      const par = cookie.split(';')[0]
      this.cookies.set(par.split('=')[0], par)
    }
    return { estado: res.status, datos: await res.json() as T }
  }

  async pedir<T>(ruta: string, metodo = 'GET', datos?: unknown, estado = 200, referencia?: string): Promise<T> {
    const respuesta = await this.solicitar<T>(ruta, metodo, datos, referencia)
    assert.equal(respuesta.estado, estado, JSON.stringify(respuesta.datos))
    return respuesta.datos
  }

  async ingresar(pin: string) {
    await this.pedir('/sesion')
    return this.pedir<{ id: string; rol: string }>('/sesion', 'POST', { pin })
  }

  conectar() {
    return new WebSocket(this.origen.replace(/^http/, 'ws') + '/eventos',
      { origin: this.origen, headers: { Cookie: this.cookie } })
  }
}

export function esperarMensaje(socket: WebSocket, esperado: 'conectado' | 'cambio') {
  return new Promise<void>((res, rej) => {
    const limite = setTimeout(() => {
      socket.off('message', escuchar)
      rej(new Error('WebSocket no entregó ' + esperado))
    }, 5000)
    function escuchar(dato: Buffer) {
      if (dato.toString() !== esperado) return
      clearTimeout(limite)
      socket.off('message', escuchar)
      res()
    }
    socket.on('message', escuchar)
  })
}

export async function apiTemporal(base: Base, secreto: string, puerto = 0) {
  const opciones = { origen: 'http://127.0.0.1:' + puerto }
  const servidor = servidorKds(ensamblarKds(base, secreto), opciones)
  servidor.listen(puerto, '127.0.0.1')
  await once(servidor, 'listening')
  const direccion = servidor.address() as AddressInfo
  opciones.origen = 'http://127.0.0.1:' + direccion.port
  return {
    origen: opciones.origen,
    puerto: direccion.port,
    async cerrar() {
      const evento = once(servidor, 'close')
      servidor.close()
      servidor.closeAllConnections()
      await evento
    },
  }
}
