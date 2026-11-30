import { readFile } from 'node:fs/promises'
import { seguridad } from '../src/server/acceso.ts'
import { postgres } from '../src/server/postgres.ts'
import { cargarDatosPresentacion } from './datos-presentacion.ts'
import { crearUsuario } from './esquema.ts'
import { migrarEsquema } from './migraciones.ts'

const url = process.env.DATABASE_URL
const secreto = process.env.KDS_SECRET ?? ''
const pin = process.env.KDS_ADMIN_PIN ?? ''
const pruebas = process.argv.includes('--pruebas')
const cron = process.argv.includes('--supabase-cron')
const pines = {
  mesero: process.env.KDS_PIN_MESERO ?? '',
  cocinero: process.env.KDS_PIN_COCINERO ?? '',
  cajero: process.env.KDS_PIN_CAJERO ?? '',
  administrador: pin,
}
if (!url) throw new Error('Configura DATABASE_URL en .env.')
seguridad(secreto)
if (pruebas) {
  const valores = Object.values(pines)
  if (new Set(valores).size !== 4 || valores.some(valor => !/^\d{6}$/.test(valor) || /^(\d)\1{5}$/.test(valor)))
    throw new Error('Configura cuatro PIN de prueba distintos de seis dígitos, sin repetir el mismo dígito.')
}

const pg = postgres(url, { certificado: process.env.DATABASE_CA?.replaceAll('\\n', '\n') })
try {
  await migrarEsquema(pg)
  await pg.base.transaccion(async datos => {
    const [usuario] = await datos.consultar('SELECT id FROM kds.usuario LIMIT 1')
    if (!usuario) {
      if (pruebas) await cargarDatosPresentacion(datos, secreto, pines)
      else {
        if (!/^\d{6}$/.test(pin)) throw new Error('Configura un KDS_ADMIN_PIN de seis dígitos para crear el primer administrador.')
        await crearUsuario(datos, secreto, { nombre: 'Administrador', rol: 'ADMINISTRADOR', pin })
      }
    }
  })
  if (cron) {
    const sql = await readFile(new URL('../Base_de_Datos/supabase-cron.sql', import.meta.url), 'utf8')
    await pg.migrar(datos => datos.ejecutar(sql))
  }
  console.log('PostgreSQL preparado para KDS.')
} finally {
  await pg.cerrar()
}
