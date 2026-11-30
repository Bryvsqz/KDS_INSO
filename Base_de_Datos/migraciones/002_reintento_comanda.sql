CREATE TABLE kds.comanda_confirmada (
  operador_id bigint NOT NULL REFERENCES kds.usuario(id),
  referencia uuid NOT NULL,
  mesa_id bigint NOT NULL REFERENCES kds.mesa(id),
  solicitud jsonb NOT NULL,
  pedido_id bigint NOT NULL UNIQUE REFERENCES kds.pedido(id),
  PRIMARY KEY (operador_id, referencia)
);
