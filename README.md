# KDS académico para restaurantes

## ¿Qué problema resuelve?

Cuando salón, cocina y caja trabajan por separado, es difícil saber qué falta preparar, qué mesa está lista y qué cuenta sigue abierta. Este sistema de pantallas de cocina (KDS) reúne esos estados en un flujo compartido: desde que se registra la comanda hasta que se cobra.

## ¿Qué hace?

- **Salón:** registra comandas por mesa, modifica ítems pendientes, consulta el avance y genera la cuenta.
- **Cocina:** organiza los ítems por estación y prioridad, y marca cada preparación como lista.
- **Caja:** cobra cuentas de salón en efectivo y gestiona pedidos para llevar o delivery.
- **Administración:** configura carta, mesas y estaciones, y revisa reportes de ventas y preparación.

## ¿Cuál fue mi participación?

Coordiné el equipo: organicé y delegué actividades y expliqué a mis compañeros cómo debía funcionar cada parte para que el flujo completo encajara. Me enfoqué en distribuir la responsabilidad y en que cada integrante entendiera cómo su tarea se conectaba con las demás.

## ¿Con qué se construyó?

**React, TypeScript y Vite** en la interfaz; **Node.js, Express y Zod** en la API; **PostgreSQL** en la persistencia. En local, WebSocket notifica cambios tras confirmar la transacción. En Vercel, la aplicación consulta el estado periódicamente. Los identificadores de operación permiten reintentar sin duplicar comandas ni comprobantes.

Usé IA como apoyo para definir requisitos, diseñar diagramas e interfaces, implementar y entender configuraciones. Revisé y probé de forma iterativa los cambios sugeridos.

## ¿Cómo se ve?

Flujo real de la aplicación en una sesión local con datos ficticios.

**Salón · Nueva comanda**

![Comanda de la mesa 03 con un plato seleccionado](docs/capturas/salon.png)

<details>
<summary>Ver cocina y el comprobante de caja</summary>

**Cocina · Cola de Parrilla**

![Comanda de la mesa 03 en la cola de Parrilla](docs/capturas/cocina.png)

**Caja · Comprobante de pago en efectivo**

![Comprobante de efectivo con el total y el vuelto](docs/capturas/caja.png)

</details>

## ¿Cómo se prueba?

Desde la raíz del repositorio, con **Node.js 24 o posterior**:

```sh
npm ci
npm run presentacion -- --nueva
```

Abre [localhost:4173](http://localhost:4173). La terminal muestra los PIN de los roles de prueba. El comando arranca PostgreSQL local y crea un perfil nuevo con una carta, mesas y usuarios ficticios. No procesa pagos reales.

Para reproducir el flujo de las capturas, envía una comanda desde Salón, marca el plato como listo en Cocina y luego como servido en Salón. Genera la cuenta y regístrala en efectivo desde Caja.

```sh
npm test
npm run test:postgres
```

La suite cubre reglas de pedidos y cobros, permisos, reintentos y un escenario controlado de sincronización con 20 terminales y 50 pedidos activos.

## ¿En qué estado está?

Prototipo académico desarrollado en equipo, con demo local y pruebas automatizadas. No se presenta como un sistema validado durante el servicio de un restaurante.

## ¿Qué mejoraría?

1. Hacer un ensayo con dispositivos reales en los tres roles y medir cuánto tarda una comanda en pasar de salón a cocina y luego a caja.
2. Simular cortes de Wi-Fi durante el servicio y mostrar con claridad cuándo el estado que se ve en pantalla está desactualizado.
3. Añadir una exportación del cierre de caja, desglosada por canal y medio de pago, para facilitar la conciliación.
