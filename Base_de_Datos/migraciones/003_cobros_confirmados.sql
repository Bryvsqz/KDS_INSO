CREATE TABLE kds.cobro_confirmado_pendiente (
  referencia uuid PRIMARY KEY,
  operador_id bigint NOT NULL REFERENCES kds.usuario(id),
  pantalla_id text NOT NULL REFERENCES kds.pantalla(id),
  metodo kds.metodo_pago NOT NULL,
  recibido numeric(12,2),
  total numeric(12,2) NOT NULL CHECK (total > 0),
  estaciones bigint[] NOT NULL CHECK (cardinality(estaciones) > 0),
  respaldo text NOT NULL,
  confirmado_el timestamptz NOT NULL DEFAULT now(),
  UNIQUE (operador_id, pantalla_id),
  CHECK ((metodo = 'POS' AND recibido IS NULL) OR
         (metodo = 'EFECTIVO' AND recibido IS NOT NULL AND recibido >= total))
);

CREATE TABLE kds.cobro_abandonado (
  referencia uuid PRIMARY KEY
);
