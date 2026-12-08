// Falla si alguna dependencia instalada tiene una licencia fuera de la lista permitida (ver docs/fase0/E0.2).
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const PERMITIDAS = new Set([
  "MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "CC0-1.0",
  "Unlicense", "Python-2.0", "BlueOak-1.0.0", "PostgreSQL", "CC-BY-4.0",
]);
const REVISION = new Set(["MPL-2.0", "LGPL-2.1", "LGPL-3.0", "LGPL-2.1-or-later", "LGPL-3.0-or-later"]);

function licenciaDe(pkg) {
  const l = pkg.license ?? pkg.licenses;
  if (typeof l === "string") return l;
  if (Array.isArray(l)) return l.map((x) => x.type ?? x).join(" OR ");
  if (l && typeof l === "object") return l.type;
  return "DESCONOCIDA";
}

function aceptable(expr) {
  const limpia = expr.replace(/[()]/g, "");
  if (limpia.includes(" OR ")) return limpia.split(" OR ").some((p) => PERMITIDAS.has(p.trim()));
  return limpia.split(" AND ").every((p) => PERMITIDAS.has(p.trim()));
}

const raiz = "node_modules";
const problemas = [];
const revisar = [];

function recorrer(dir) {
  if (!existsSync(dir)) return;
  for (const nombre of readdirSync(dir)) {
    if (nombre.startsWith(".")) continue;
    const ruta = join(dir, nombre);
    if (nombre.startsWith("@")) { recorrer(ruta); continue; }
    const archivo = join(ruta, "package.json");
    if (!existsSync(archivo)) continue;
    const pkg = JSON.parse(readFileSync(archivo, "utf8"));
    if (pkg.private) continue;
    const lic = licenciaDe(pkg);
    if (REVISION.has(lic)) revisar.push(`${pkg.name}@${pkg.version}: ${lic}`);
    else if (!aceptable(lic)) problemas.push(`${pkg.name}@${pkg.version}: ${lic}`);
    recorrer(join(ruta, "node_modules"));
  }
}

recorrer(raiz);
if (revisar.length) console.warn(`Requieren revisión manual:\n  ${revisar.join("\n  ")}`);
if (problemas.length) {
  console.error(`Licencias no permitidas:\n  ${problemas.join("\n  ")}`);
  process.exit(1);
}
console.log("Licencias verificadas: todas permitidas.");
