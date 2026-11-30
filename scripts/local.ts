import { createHmac, randomBytes, randomInt } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { servidorKds } from '../src/server/http.ts'
import { ensamblarKds } from '../src/server/ensamblar.ts'
import { cargarDatosPresentacion } from './datos-presentacion.ts'
import { crearUsuario } from './esquema.ts'
import { abrirPostgresLocal } from './postgres-local.ts'

const presentacion = process.argv.includes('--presentacion')
const nuevaPresentacion = presentacion && process.argv.includes('--nueva')
const perfil = nuevaPresentacion ? 'presentacion-' + Date.now() : presentacion ? 'presentacion' : 'operacion'
const directorioDatos = resolve(process.env.KDS_DATA_DIR ?? join(
  process.env.LOCALAPPDATA ?? homedir(), 'KDS-restaurante',
), perfil)
const puerto = Number(process.env.PORT_LOCAL ?? 4173)
const origen = 'http://localhost:' + puerto
await mkdir(directorioDatos, { recursive: true })
const archivoSecreto = join(directorioDatos, 'clave-servidor')
await writeFile(archivoSecreto, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }).catch(error => {
  if (error.code !== 'EEXIST') throw error
})
const secreto = await readFile(archivoSecreto, 'utf8')
const conexion = await abrirPostgresLocal({
  directorio: join(directorioDatos, 'postgres'),
  puerto: Number(process.env.PG_PORT_LOCAL ?? (presentacion ? 55433 : 55432)),
  clave: createHmac('sha256', secreto).update('postgres-local').digest('hex'),
})

try {
  const pinInicial = await conexion.base.transaccion(async datos => {
    const [usuario] = await datos.consultar('SELECT id FROM kds.usuario LIMIT 1')
    if (usuario) return
    if (presentacion) await cargarDatosPresentacion(datos, secreto)
    else {
      const pin = process.env.KDS_ADMIN_PIN || String(randomInt(100000, 1000000))
      await crearUsuario(datos, secreto, { nombre: 'Administrador', rol: 'ADMINISTRADOR', pin })
      if (!process.env.KDS_ADMIN_PIN) return pin
    }
  })
  if (pinInicial) console.log('El PIN inicial de Administración es ' + pinInicial)
} catch (error) {
  await conexion.cerrar()
  throw error
}

const servidor = servidorKds(ensamblarKds(conexion.base, secreto), { origen, presentacion })
servidor.listen(puerto, 'localhost', () => {
  console.log('KDS disponible en ' + origen)
  if (presentacion) console.log('Salón 111111 · Cocina 222222 · Caja 333333 · Administración 444444')
})
servidor.on('error', async error => {
  console.error(error.message)
  await conexion.cerrar()
  process.exitCode = 1
})
for (const senal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(senal, () => servidor.close(() => { void conexion.cerrar() }))
}
