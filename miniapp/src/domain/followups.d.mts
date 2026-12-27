import type { Itinerary } from './map-data.mjs';
import type { Message } from './travel.mjs';
export function followups(message?: Message | null, itinerary?: Pick<Itinerary, 'destination'> | null, query?: string): string[];
