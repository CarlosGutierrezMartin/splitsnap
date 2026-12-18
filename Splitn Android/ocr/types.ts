/** Una linea de texto reconocida por el OCR, con su caja delimitadora. */
export interface OcrLine {
  text: string;
  /** Confianza del reconocedor, 0..1. */
  score: number;
  /** Caja normalizada a partir del poligono devuelto por el detector. */
  box: BoundingBox;
  /**
   * Los cuatro vertices que devuelve el detector, en el orden superior
   * izquierdo, superior derecho, inferior derecho, inferior izquierdo.
   *
   * El detector ajusta un rectangulo girado a cada trozo de texto, asi que
   * sus bordes dan la inclinacion real de esa linea. `deskew` lo usa para
   * enderezar el ticket. Es opcional porque los datos de prueba antiguos y
   * los tickets guardados no lo traen.
   */
  poly?: Array<[number, number]>;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Centro vertical, precalculado porque el agrupador lo usa en bucle. */
  centerY: number;
}

export interface OcrOutput {
  lines: OcrLine[];
  image: { width: number; height: number };
  /** Milisegundos totales de inferencia, para el panel de diagnostico. */
  elapsedMs: number;
}

/** Progreso de la carga del motor, para poder enseñar algo mientras baja 21 MB. */
export type OcrLoadPhase = 'idle' | 'downloading' | 'initializing' | 'ready' | 'error';

export interface OcrStatus {
  phase: OcrLoadPhase;
  /** De donde salen los modelos: auto-hospedados o CDN oficial. */
  source: 'local' | 'remote' | 'unknown';
  message?: string;
  /**
   * Avance de la descarga, en bytes.
   *
   * Ausente cuando no se puede medir: los modelos del CDN oficial los pide el
   * propio SDK, que no informa de nada. En ese caso la vista enseña una
   * espera indeterminada en vez de un porcentaje inventado.
   */
  progress?: { loaded: number; total: number };
}
