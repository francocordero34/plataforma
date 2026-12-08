/** Error de negocio con código estable y mensaje en español para el usuario. */
export class ErrorApp extends Error {
  constructor(
    readonly estadoHttp: number,
    readonly codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

export const noAutenticado = () => new ErrorApp(401, "no_autenticado", "Debes iniciar sesión.");
/** Se usa 404 también cuando el recurso existe pero no hay acceso, para no revelar su existencia. */
export const noEncontrado = () => new ErrorApp(404, "no_encontrado", "No encontramos lo que buscas.");
export const prohibido = (mensaje = "No tienes permiso para esta acción.") => new ErrorApp(403, "prohibido", mensaje);
