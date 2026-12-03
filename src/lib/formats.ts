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

export const DVD_SCREEN_FORMATS = ["widescreen", "fullscreen", "both"] as const;
export const dvdScreenFormatSchema = z.enum(DVD_SCREEN_FORMATS);
export type DvdScreenFormat = typeof DVD_SCREEN_FORMATS[number];
export const DVD_SCREEN_FORMAT_LABELS: Record<DvdScreenFormat, string> = {
  widescreen: "Widescreen",
  fullscreen: "Fullscreen",
  both: "Both",
};
