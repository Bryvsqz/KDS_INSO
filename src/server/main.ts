import { servidorKds } from './http.ts'
import { postgres } from './postgres.ts'
import { ensamblarKds } from './ensamblar.ts'

const url = process.env.DATABASE_URL
if (!url) throw new Error('Configura DATABASE_URL en .env.')
const puerto = Number(process.env.PORT ?? 3001)
const origen = process.env.PUBLIC_ORIGIN ?? 'http://localhost:' + puerto
const conexion = postgres(url)
const servicios = ensamblarKds(conexion.base, process.env.KDS_SECRET ?? '')

try {
  await servicios.comprobar()
} catch (error) {
  await conexion.cerrar()
  throw error
}
const servidor = servidorKds(servicios, { origen })
servidor.listen(puerto, process.env.HOST ?? '127.0.0.1', () => console.log('KDS disponible en ' + origen))
servidor.on('error', async error => {
  console.error(error.message)
  await conexion.cerrar()
  process.exitCode = 1
})
for (const senal of ['SIGINT', 'SIGTERM'] as const)
  process.once(senal, () => servidor.close(() => { void conexion.cerrar() }))
