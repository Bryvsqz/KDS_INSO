CREATE TABLE kds.reserva_cobro (
  referencia uuid PRIMARY KEY,
  sesion_id bigint NOT NULL UNIQUE REFERENCES kds.sesion(id),
  total numeric(12,2) NOT NULL CHECK (total > 0),
  estaciones bigint[] NOT NULL CHECK (cardinality(estaciones) > 0),
  respaldo text NOT NULL
);

CREATE TABLE kds.intentos_acceso_red (
  huella text PRIMARY KEY,
  ventana timestamptz NOT NULL,
  cantidad integer NOT NULL
);

CREATE FUNCTION kds.mantenimiento_nube() RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $func$
BEGIN
  IF NOT pg_catalog.pg_try_advisory_xact_lock(267931) THEN
    RETURN;
  END IF;

  WITH vencidas AS (
    UPDATE kds.sesion SET fin=ultima_actividad+interval '15 minutes'
      WHERE fin IS NULL AND ultima_actividad<=now()-interval '15 minutes'
      RETURNING usuario_id,pantalla_id
  )
  INSERT INTO kds.registro_auditoria(usuario_id,pantalla_id,fecha_hora,accion,resultado)
    SELECT usuario_id,pantalla_id,now(),'CERRAR_SESION','INACTIVIDAD' FROM vencidas;

  DELETE FROM kds.reserva_cobro r USING kds.sesion s WHERE r.sesion_id=s.id AND s.fin IS NOT NULL;
  UPDATE kds.pedido SET alias_cliente=NULL
    WHERE canal='PARA_LLEVAR' AND alias_cliente IS NOT NULL AND hora_listo<=now()-interval '60 minutes';
  DELETE FROM kds.intentos_acceso_red WHERE ventana<=now()-interval '1 day';
END;
$func$;

REVOKE EXECUTE ON FUNCTION kds.mantenimiento_nube() FROM PUBLIC;
