import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import type { Conexion } from '../src/server/core.ts'
import { sqlEsquema } from './esquema.ts'

const carpeta = new URL('../Base_de_Datos/migraciones/', import.meta.url)
const baseInicial = '001_esquema_kds.sql'

export async function migrarEsquema(conexion: Conexion) {
  const esquema = (await sqlEsquema()).replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '')
  const nombres = (await readdir(carpeta)).filter(nombre => /^\d{3}_[a-z0-9_]+\.sql$/.test(nombre)).sort()
  const migraciones = [{ nombre: baseInicial, sql: esquema }]
  for (const nombre of nombres) migraciones.push({ nombre, sql: await readFile(new URL(nombre, carpeta), 'utf8') })

  return conexion.migrar(async datos => {
    const [estado] = await datos.consultar<{ existe: boolean }>(
      "SELECT to_regclass('kds.usuario') IS NOT NULL AS existe",
    )
    if (!estado.existe) await datos.ejecutar(esquema)
    await datos.ejecutar(`CREATE TABLE IF NOT EXISTS kds.migracion (
      nombre text PRIMARY KEY, sha256 text NOT NULL, aplicada_el timestamptz NOT NULL DEFAULT now()
    )`)
    const aplicadas = await datos.consultar<{ nombre: string; sha256: string }>('SELECT nombre,sha256 FROM kds.migracion')
    const comprobantes = new Map(aplicadas.map(fila => [fila.nombre, fila.sha256]))
    const ejecutadas: string[] = []
    for (const migracion of migraciones) {
      const huella = createHash('sha256').update(migracion.sql.replace(/\r\n/g, '\n')).digest('hex')
      const previa = comprobantes.get(migracion.nombre)
      if (previa) {
        if (previa !== huella) throw new Error('Cambió una migración ya aplicada: ' + migracion.nombre)
        continue
      }
      if (migracion.nombre !== baseInicial) await datos.ejecutar(migracion.sql)
      await datos.consultar('INSERT INTO kds.migracion(nombre,sha256) VALUES ($1,$2)', [migracion.nombre, huella])
      ejecutadas.push(migracion.nombre)
    }
    return ejecutadas
  })
}
