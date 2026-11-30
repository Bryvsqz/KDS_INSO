import { readFile } from 'node:fs/promises'
import { seguridad } from '../src/server/acceso.ts'
import type { Datos, Rol } from '../src/server/core.ts'

export const sqlEsquema = () => readFile(new URL('../Base_de_Datos/KDS.sql', import.meta.url), 'utf8')

export async function crearUsuario(base: Datos, secreto: string, usuario: { nombre: string; pin: string; rol: Rol; activo?: boolean }) {
  if (!/^\d{6}$/.test(usuario.pin)) throw new Error('El PIN debe contener seis dígitos.')
  const crypto = seguridad(secreto)
  const pin = await crypto.crearPin(usuario.pin)
  const [fila] = await base.consultar<{ id: string }>(
    'INSERT INTO kds.usuario(nombre,rol,hash_pin,salt_pin,activo) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [usuario.nombre, usuario.rol, pin.hash, pin.salt, usuario.activo ?? true],
  )
  return fila.id
}
