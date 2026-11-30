import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

export function selladorCobro(secreto: string) {
  const clave = createHmac('sha256', secreto).update('respaldo-cobro-llevar').digest()
  return {
    sellar(referencia: string, dato: object) {
      const vector = randomBytes(12)
      const cifrado = createCipheriv('aes-256-gcm', clave, vector)
      cifrado.setAAD(Buffer.from(referencia))
      const contenido = Buffer.concat([cifrado.update(JSON.stringify(dato), 'utf8'), cifrado.final()])
      return Buffer.concat([vector, cifrado.getAuthTag(), contenido]).toString('base64url')
    },
    abrir<T>(referencia: string, respaldo?: string): T | undefined {
      if (!respaldo) return
      try {
        const paquete = Buffer.from(respaldo, 'base64url')
        const cifrado = createDecipheriv('aes-256-gcm', clave, paquete.subarray(0, 12))
        cifrado.setAAD(Buffer.from(referencia))
        cifrado.setAuthTag(paquete.subarray(12, 28))
        return JSON.parse(Buffer.concat([cifrado.update(paquete.subarray(28)), cifrado.final()]).toString('utf8')) as T
      } catch {
        return undefined
      }
    },
  }
}
