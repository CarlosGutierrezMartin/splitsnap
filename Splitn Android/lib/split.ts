import type { ItemInstance, ParsedItem, Participant, Receipt } from '../types';

/**
 * Aritmetica del reparto.
 *
 * Funciones puras a proposito: son la unica parte de la app donde un error
 * se traduce en que alguien pague de mas, asi que conviene poder testearlas
 * sin montar React ni IndexedDB.
 */

/** Crea el estado inicial: una unidad sin repartir por cada unidad comprada. */
export function createItemStates(items: ParsedItem[]): Record<string, ItemInstance[]> {
  const states: Record<string, ItemInstance[]> = {};
  for (const item of items) {
    const units = Math.max(1, Math.round(item.quantity));
    states[item.id] = Array.from({ length: units }, (_, instanceId) => ({
      instanceId,
      totalParts: 1,
      claims: {},
    }));
  }
  return states;
}

/**
 * Tope de partes en que se puede dividir una unidad.
 *
 * No hay razon tecnica para limitarlo a un numero pequeño: una tortilla entre
 * 30 personas es raro pero legitimo. El tope solo evita denominadores
 * absurdos que darian importes de cero coma nada.
 */
export const MAX_PARTS = 99;

/** Partes ya reclamadas de una unidad. */
export function claimedParts(instance: ItemInstance): number {
  return Object.values(instance.claims).reduce((sum, parts) => sum + parts, 0);
}

/** Partes libres de una unidad. Nunca negativo. */
export function freeParts(instance: ItemInstance): number {
  return Math.max(0, instance.totalParts - claimedParts(instance));
}

/** Una unidad esta cubierta cuando no le quedan partes libres. */
export function isFullyClaimed(instance: ItemInstance): boolean {
  return freeParts(instance) === 0;
}

export interface Totals {
  /** Suma de todas las lineas del ticket. */
  bill: number;
  /** Parte del ticket que ya tiene dueno. */
  claimed: number;
  /** Parte sin asignar. */
  remaining: number;
  /** Cuanto debe cada participante. */
  perParticipant: Record<string, number>;
  /** Cuantas unidades toca cada participante, para el subtitulo de la ficha. */
  unitsPerParticipant: Record<string, number>;
  /** Porcentaje repartido, 0..100. */
  progress: number;
}

/** Calcula todos los totales de un ticket en una sola pasada. */
export function computeTotals(receipt: Receipt): Totals {
  const perParticipant: Record<string, number> = {};
  const unitsPerParticipant: Record<string, number> = {};
  for (const participant of receipt.participants) {
    perParticipant[participant.id] = 0;
    unitsPerParticipant[participant.id] = 0;
  }

  let bill = 0;
  let claimed = 0;

  for (const item of receipt.items) {
    bill += item.totalPrice;
    const instances = receipt.itemStates[item.id] ?? [];

    for (const instance of instances) {
      // Un denominador invalido haria que el coste se fuera a infinito y se
      // propagara a todos los totales, asi que se acota aqui.
      const parts = Math.max(1, instance.totalParts);

      for (const [participantId, claimedShare] of Object.entries(instance.claims)) {
        const cost = (item.unitPrice / parts) * claimedShare;
        claimed += cost;
        // Un reparto puede apuntar a alguien ya borrado: su coste sigue
        // contando como asignado, pero no hay a quien sumarselo.
        const current = perParticipant[participantId];
        if (current !== undefined) {
          perParticipant[participantId] = current + cost;
          unitsPerParticipant[participantId] = (unitsPerParticipant[participantId] ?? 0) + claimedShare / parts;
        }
      }
    }
  }

  const round = (value: number) => Math.round(value * 100) / 100;
  for (const [id, value] of Object.entries(perParticipant)) perParticipant[id] = round(value);

  bill = round(bill);
  claimed = round(claimed);

  return {
    bill,
    claimed,
    remaining: round(bill - claimed),
    perParticipant,
    unitsPerParticipant,
    // Un ticket vacio daria 0/0 = NaN y romperia el ancho de la barra.
    progress: bill > 0 ? Math.min(100, (claimed / bill) * 100) : 0,
  };
}

/**
 * Fija cuantas partes de una unidad tiene un participante.
 *
 * Es lo que permite coger varias partes de la misma unidad: con una tortilla
 * partida en cinco, alguien puede quedarse dos quintos. El interruptor de
 * antes solo sabia poner uno o ninguno, asi que 2/5 era inexpresable.
 *
 * El valor se acota a lo que queda libre mas lo que ya tenia esa persona:
 * nadie puede reclamar mas partes de las que hay.
 */
export function setParticipantParts(
  instance: ItemInstance,
  participantId: string,
  parts: number,
): ItemInstance {
  const mine = instance.claims[participantId] ?? 0;
  const available = freeParts(instance) + mine;
  const next = Math.max(0, Math.min(available, Math.round(parts)));

  const claims = { ...instance.claims };
  if (next === 0) delete claims[participantId];
  else claims[participantId] = next;

  return { ...instance, claims };
}

/**
 * Reclama o suelta una parte de una unidad para un participante.
 *
 * Un solo gesto alterna entre los dos estados: si ya tengo parte, la suelto;
 * si no y queda sitio, la cojo. Sigue siendo lo natural para unidades
 * enteras; para unidades partidas se usa `setParticipantParts`.
 */
export function togglePart(
  instance: ItemInstance,
  participantId: string,
): ItemInstance {
  const mine = instance.claims[participantId] ?? 0;
  const claims = { ...instance.claims };

  if (mine > 0) {
    if (mine === 1) delete claims[participantId];
    else claims[participantId] = mine - 1;
  } else if (freeParts(instance) > 0) {
    claims[participantId] = 1;
  } else {
    return instance;
  }

  return { ...instance, claims };
}

/** Partes de una unidad que tienen los demas. */
export function othersParts(instance: ItemInstance, participantId: string): number {
  return claimedParts(instance) - (instance.claims[participantId] ?? 0);
}

/**
 * Casillas que ocupa una persona en una unidad partida.
 *
 * El reparto solo guarda cuantas partes tiene cada cual, no cuales. Las de
 * los demas se pintan siempre al principio; las propias se quedan donde se
 * tocaron (`remembered`) mientras sigan encajando, y si no, se colocan
 * seguidas detras de las ajenas.
 */
export function ownSlots(
  instance: ItemInstance,
  participantId: string,
  remembered: number[] = [],
): number[] {
  const mine = instance.claims[participantId] ?? 0;
  const first = othersParts(instance, participantId);
  const fits =
    remembered.length === mine &&
    remembered.every((slot) => slot >= first && slot < instance.totalParts);
  return fits ? remembered : Array.from({ length: mine }, (_, i) => first + i);
}

/** Minimo de partes posible sin quitarle a nadie las que ya ha cogido. */
export function minPartsFor(instance: ItemInstance, participantId: string): number {
  return Math.max(2, othersParts(instance, participantId));
}

/**
 * Cambia en cuantas partes se divide una unidad, este ya partida o no.
 *
 * Los demas conservan las partes que tenian: corregir un 5 por un 6 no puede
 * borrar en silencio lo que otra persona ya eligio. Lo propio se recorta a lo
 * que quede. Al partir por primera vez, quien parte se queda una parte, que
 * es lo que quiere el 99% de las veces.
 */
export function setInstanceParts(
  instance: ItemInstance,
  parts: number,
  participantId: string,
): ItemInstance {
  const others = othersParts(instance, participantId);
  const totalParts = Math.max(1, others, Math.min(MAX_PARTS, Math.round(parts)));
  const wanted = instance.totalParts === 1 ? 1 : instance.claims[participantId] ?? 0;
  const mine = Math.min(wanted, totalParts - others);

  const claims = { ...instance.claims };
  if (mine > 0) claims[participantId] = mine;
  else delete claims[participantId];
  return { ...instance, totalParts, claims };
}

/** Asigna la unidad entera a un participante, descartando repartos previos. */
export function takeWholeUnit(instance: ItemInstance, participantId: string): ItemInstance {
  return { ...instance, totalParts: 1, claims: { [participantId]: 1 } };
}

/** Reparte todas las unidades sin asignar a partes iguales entre todos. */
export function splitRemainderEvenly(receipt: Receipt): Record<string, ItemInstance[]> {
  const participants = receipt.participants;
  if (participants.length === 0) return receipt.itemStates;

  const next: Record<string, ItemInstance[]> = {};
  for (const [itemId, instances] of Object.entries(receipt.itemStates)) {
    next[itemId] = instances.map((instance) => {
      if (claimedParts(instance) > 0) return instance;
      return {
        ...instance,
        totalParts: participants.length,
        claims: Object.fromEntries(participants.map((p) => [p.id, 1])),
      };
    });
  }
  return next;
}

/** Quita a un participante de todo el ticket, liberando lo que tenia. */
export function removeParticipantClaims(
  itemStates: Record<string, ItemInstance[]>,
  participantId: string,
): Record<string, ItemInstance[]> {
  const next: Record<string, ItemInstance[]> = {};
  for (const [itemId, instances] of Object.entries(itemStates)) {
    next[itemId] = instances.map((instance) => {
      if (instance.claims[participantId] === undefined) return instance;
      const claims = { ...instance.claims };
      delete claims[participantId];
      return { ...instance, claims };
    });
  }
  return next;
}

/** Desglose de lo que le toca a una persona, para compartir el resumen. */
export interface ParticipantBreakdown {
  participant: Participant;
  lines: Array<{ name: string; share: number; cost: number }>;
  total: number;
}

export function breakdownFor(receipt: Receipt, participant: Participant): ParticipantBreakdown {
  const lines: ParticipantBreakdown['lines'] = [];
  let total = 0;

  for (const item of receipt.items) {
    let share = 0;
    let cost = 0;

    for (const instance of receipt.itemStates[item.id] ?? []) {
      const claimedShare = instance.claims[participant.id];
      if (!claimedShare) continue;
      const parts = Math.max(1, instance.totalParts);
      share += claimedShare / parts;
      cost += (item.unitPrice / parts) * claimedShare;
    }

    if (share > 0) {
      const rounded = Math.round(cost * 100) / 100;
      lines.push({ name: item.name, share, cost: rounded });
      total += rounded;
    }
  }

  return { participant, lines, total: Math.round(total * 100) / 100 };
}
