import { z } from 'zod';

export const idSchema = z.string().min(1).max(64);
export const isoDateTimeSchema = z.iso.datetime({ offset: true });
export const latSchema = z.number().min(-90).max(90);
export const lngSchema = z.number().min(-180).max(180);
export const latLngSchema = z.strictObject({ lat: latSchema, lng: lngSchema });

export type LatLng = z.infer<typeof latLngSchema>;
