# KDS INSO

Sistema de pantallas de cocina para coordinar salón, cocina y caja. Cuando cada área lleva su propio registro, cuesta saber qué falta preparar, qué mesa está lista para atenderse y qué cuenta sigue abierta. El KDS conecta esos pasos en un solo flujo, de la comanda al cobro.

Es un **proyecto académico en equipo**, con una demo local y pruebas automatizadas. No se ha validado durante el servicio de un restaurante.

## De la comanda al cobro

- **Salón** registra comandas por mesa, modifica ítems pendientes, consulta el avance y genera la cuenta.
- **Cocina** organiza las preparaciones por estación y prioridad, y marca cada ítem como listo.
- **Caja** cobra en efectivo las cuentas de salón y gestiona pedidos para llevar y delivery.
- **Administración** configura la carta, las mesas y las estaciones, y consulta reportes de ventas y preparación.

La siguiente comanda se registró en una sesión local de la aplicación con datos ficticios.

![Salón: comanda de la mesa 03 con un plato seleccionado](docs/capturas/salon.png)

<details>
<summary>Ver la cola de Parrilla y el comprobante de caja</summary>

![Cocina: comanda de la mesa 03 en la cola de Parrilla](docs/capturas/cocina.png)

![Caja: comprobante en efectivo con el total y el vuelto](docs/capturas/caja.png)

</details>

## Desarrollo en equipo

Coordiné el equipo: organicé y delegué actividades, y expliqué cómo debía funcionar cada parte para que el flujo completo encajara. Me enfoqué en distribuir la responsabilidad y en que cada integrante entendiera cómo su tarea se conectaba con las demás.

La interfaz está hecha con **React, TypeScript y Vite**; la API usa **Node.js, Express y Zod**, con **PostgreSQL** para la persistencia. En local, WebSocket notifica los cambios después de confirmar la transacción; en Vercel, la aplicación consulta el estado periódicamente. Los identificadores de operación permiten reintentar sin duplicar comandas ni comprobantes.

Usé IA como apoyo para definir requisitos, diseñar diagramas e interfaces, implementar y entender configuraciones. Revisé y probé los cambios sugeridos antes de darlos por buenos.

## Demo local

Desde la raíz del repositorio, con **Node.js 24 o posterior**:

```sh
npm ci
npm run presentacion -- --nueva
```

Abre [localhost:4173](http://localhost:4173). La terminal muestra los PIN de prueba. El comando arranca PostgreSQL local y crea un perfil nuevo con carta, mesas y usuarios ficticios. No procesa pagos reales.

Para reproducir el recorrido de las capturas, envía una comanda desde Salón, marca el plato como listo en Cocina y luego como servido en Salón. Genera la cuenta y cobra en efectivo desde Caja.

```sh
npm test
npm run test:postgres
```

La suite cubre reglas de pedidos y cobros, permisos, reintentos y un escenario controlado de sincronización con 20 terminales y 50 pedidos activos.

## Próximos pasos

1. Ensayar con dispositivos reales en los tres roles y medir el tiempo de paso de salón a cocina y a caja.
2. Simular cortes de Wi-Fi durante el servicio y distinguir con claridad el estado desactualizado del sincronizado.
3. Exportar el cierre de caja por canal y medio de pago para facilitar la conciliación.
