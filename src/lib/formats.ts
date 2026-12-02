import { z } from "zod";

export const FORMATS = ["dvd", "bluray", "vhs", "digital"] as const;
export type Format = typeof FORMATS[number];
export const FORMAT_LABELS: Record<Format, string> = {
  dvd: "DVD",
  bluray: "Blu-ray",
  vhs: "VHS",
  digital: "Digital",
};
export const formatSchema = z.enum(FORMATS);
export const formatsSchema = z.array(formatSchema).min(1).max(FORMATS.length)
  .refine((formats) => new Set(formats).size === formats.length, "Choose each format only once.");
