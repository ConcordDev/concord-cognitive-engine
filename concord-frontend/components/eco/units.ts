/**
 * Weather arrives in °C and km/h. US English readers see °F and mph; everyone
 * else sees the source units. The numbers are converted, never re-fetched.
 */
export const usesUsUnits = () => typeof navigator !== 'undefined' && /^en-US$/i.test(navigator.language || '');
export const tempOf = (c: number, us = usesUsUnits()) => Math.round(us ? (c * 9) / 5 + 32 : c);
export const tempUnit = (us = usesUsUnits()) => (us ? '°F' : '°C');
export const windOf = (kmh: number, us = usesUsUnits()) => `${Math.round(us ? kmh / 1.609344 : kmh)} ${us ? 'mph' : 'km/h'}`;
