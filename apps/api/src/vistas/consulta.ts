import type { DefinicionCampo } from "../catalogo/campos.js";
import { RE_DECIMAL, fechaValida } from "../catalogo/campos.js";
import { datosInvalidos } from "../catalogo/servicio.js";
import type { Filtro, Orden } from "./definicion.js";

/**
 * Traduce filtros y orden a SQL parametrizado. Las claves de campo se comprueban contra la
 * definición del tipo y viajan siempre como parámetros; ningún texto del usuario se concatena (T11).
 */
export function construirConsulta(campos: DefinicionCampo[], filtros: Filtro[], orden: Orden[], params: unknown[]) {
  const porClave = new Map(campos.map((c) => [c.clave, c]));
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const expr = (c: DefinicionCampo) => {
    const k = p(c.clave);
    switch (c.tipo) {
      case "numero":
        return `(o.atributos ->> ${k})::numeric`;
      case "dinero":
        return `(o.atributos -> ${k} ->> 'monto')::numeric`;
      case "fecha":
        return `(o.atributos ->> ${k})::date`;
      case "booleano":
        return `(o.atributos ->> ${k})::boolean`;
      default:
        return `(o.atributos ->> ${k})`;
    }
  };
  const valor = (c: DefinicionCampo, v: unknown) => {
    if (c.tipo === "numero" || c.tipo === "dinero") {
      if (typeof v !== "string" || !RE_DECIMAL.test(v)) throw datosInvalidos([`Filtro sobre «${c.nombre}»: número inválido.`]);
      return `${p(v)}::numeric`;
    }
    if (c.tipo === "fecha") {
      if (typeof v !== "string" || !fechaValida(v)) throw datosInvalidos([`Filtro sobre «${c.nombre}»: fecha inválida.`]);
      return `${p(v)}::date`;
    }
    if (c.tipo === "booleano") return `${p(v === true || v === "true")}::boolean`;
    return p(String(v));
  };

  const condiciones: string[] = [];
  for (const f of filtros) {
    const c = porClave.get(f.campo);
    if (!c) throw datosInvalidos([`El filtro usa un campo que no existe: ${f.campo}.`]);
    const e = expr(c);
    switch (f.operador) {
      case "vacio":
        condiciones.push(`${e} IS NULL`);
        break;
      case "no_vacio":
        condiciones.push(`${e} IS NOT NULL`);
        break;
      case "contiene": {
        const escapado = String(f.valor).replace(/[\\%_]/g, (m) => "\\" + m);
        condiciones.push(`${e} ILIKE ${p("%" + escapado + "%")}`);
        break;
      }
      case "igual":
        condiciones.push(`${e} = ${valor(c, f.valor)}`);
        break;
      case "distinto":
        condiciones.push(`${e} IS DISTINCT FROM ${valor(c, f.valor)}`);
        break;
      case "mayor":
        condiciones.push(`${e} > ${valor(c, f.valor)}`);
        break;
      case "mayor_igual":
        condiciones.push(`${e} >= ${valor(c, f.valor)}`);
        break;
      case "menor":
        condiciones.push(`${e} < ${valor(c, f.valor)}`);
        break;
      case "menor_igual":
        condiciones.push(`${e} <= ${valor(c, f.valor)}`);
        break;
    }
  }
  const ordenSql = orden.map((o) => {
    const c = porClave.get(o.campo);
    if (!c) throw datosInvalidos([`El orden usa un campo que no existe: ${o.campo}.`]);
    return `${expr(c)} ${o.direccion === "desc" ? "DESC" : "ASC"} NULLS LAST`;
  });
  ordenSql.push("o.creado_en ASC", "o.id ASC");
  return { donde: condiciones.length ? ` AND ${condiciones.join(" AND ")}` : "", orden: ordenSql.join(", ") };
}
