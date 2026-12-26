'use client';
/**
 * The place Eco reads weather, air and wildlife for when the browser won't
 * share a location. There is no stand-in city: until someone gives a place,
 * the cards ask for one. A place typed in any Eco card is kept on this device
 * and shared with the others.
 */
export interface EcoPlace { lat: number; lng: number }

const KEY = 'eco-place';
export const ECO_PLACE_EVENT = 'eco-place';

export function readEcoPlace(): EcoPlace | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<EcoPlace> | null;
    if (p && isPlace(Number(p.lat), Number(p.lng))) return { lat: Number(p.lat), lng: Number(p.lng) };
  } catch { /* private window */ }
  return null;
}

export function saveEcoPlace(place: EcoPlace): void {
  if (!isPlace(place.lat, place.lng)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ lat: place.lat, lng: place.lng }));
    window.dispatchEvent(new Event(ECO_PLACE_EVENT));
  } catch { /* not remembered */ }
}

export function isPlace(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/** Parses two text fields into a place, or null when either is blank or out of range. */
export function parsePlace(latText: string, lngText: string): EcoPlace | null {
  if (latText.trim() === '' || lngText.trim() === '') return null;
  const lat = Number(latText), lng = Number(lngText);
  return isPlace(lat, lng) ? { lat, lng } : null;
}
