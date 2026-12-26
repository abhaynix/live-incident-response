import type {
  CreateBroadcastInput,
  CreateHazardInput,
  CreateIncidentInput,
  CreateLookRequestInput,
  LatLng,
} from '@lir/shared';

export type Random = () => number;

export const DEMO_CENTER: LatLng = { lat: 18.6298, lng: 73.7997 };

const HAZARDS = [
  'Venting gas cylinder at Tank 3',
  'Solvent store smoke, Building C',
  'Runoff pooling near loading dock',
  'Roof section unstable, east side',
  'Drum leak by north gate',
] as const;
const NOTES = ['Check behind Building C', 'Look at Tank 3 base', 'Confirm north gate is clear'] as const;
const ORDERS = [
  'All crews pull back to staging',
  'Wind shift, move upwind now',
  'Hazmat team report at north gate',
] as const;
const SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;

export function pick<T>(items: readonly [T, ...T[]] | readonly T[], random: Random): T {
  const item = items[Math.min(items.length - 1, Math.floor(random() * items.length))];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
}

/** A point within about 200 m of the site. */
function near(center: LatLng, random: Random): LatLng {
  const offset = () => (random() - 0.5) * 0.004;
  return { lat: center.lat + offset(), lng: center.lng + offset() };
}

export const demoIncident = (): CreateIncidentInput => ({
  title: 'Chemical warehouse fire',
  type: 'CHEMICAL_FIRE',
  centerLat: DEMO_CENTER.lat,
  centerLng: DEMO_CENTER.lng,
  ownerName: 'Incident Owner',
  ownerOrgRole: 'Site Lead',
});

export const hazard = (center: LatLng, random: Random = Math.random): CreateHazardInput => ({
  label: pick(HAZARDS, random),
  severity: pick(SEVERITIES, random),
  ...near(center, random),
});

export const lookRequest = (center: LatLng, random: Random = Math.random): CreateLookRequestInput => ({
  note: pick(NOTES, random),
  ...near(center, random),
});

export const broadcast = (random: Random = Math.random): CreateBroadcastInput => ({
  body: pick(ORDERS, random),
  requiresAck: true,
});
