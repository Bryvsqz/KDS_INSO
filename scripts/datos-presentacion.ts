import type { Datos } from '../src/server/core.ts'
import { crearUsuario } from './esquema.ts'

type Pines = { mesero: string; cocinero: string; cajero: string; administrador: string }

export async function cargarDatosPresentacion(base: Datos, secreto: string, pines: Pines = {
  mesero: '111111', cocinero: '222222', cajero: '333333', administrador: '444444',
}) {
  await base.consultar(`INSERT INTO kds.mesa(numero,capacidad) VALUES
    (1,2),(2,4),(3,4),(4,6),(5,4),(6,2),(7,4),(8,4),(9,6),(10,2),(11,4),(12,8)`)
  await base.consultar("INSERT INTO kds.estacion_cocina(nombre) VALUES ('Parrilla'),('Guarniciones'),('Bebidas')")
  await base.consultar("INSERT INTO kds.categoria(nombre) VALUES ('Parrilla'),('Guarniciones'),('Bebidas')")
  await base.consultar(`INSERT INTO kds.plato(categoria_id,estacion_cocina_id,nombre,precio_vigente,disponible) VALUES
    (1,1,'Pollo a la brasa ¼',27.90,true),(1,1,'Pollo a la brasa ½',49.90,true),
    (1,NULL,'Brochetas de pollo',31.00,true),(2,2,'Papas crocantes',9.50,true),
    (2,2,'Ensalada de la casa',13.50,true),(2,2,'Puré de papa',10.00,false)`)
  await crearUsuario(base, secreto, { nombre: 'Valeria Ríos', rol: 'MESERO', pin: pines.mesero })
  await crearUsuario(base, secreto, { nombre: 'Javier Núñez', rol: 'COCINERO', pin: pines.cocinero })
  await crearUsuario(base, secreto, { nombre: 'Diego Campos', rol: 'CAJERO', pin: pines.cajero })
  await crearUsuario(base, secreto, { nombre: 'Lucía Paredes', rol: 'ADMINISTRADOR', pin: pines.administrador })
}
