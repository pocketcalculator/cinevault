import type { DvdScreenFormat, Format } from "./formats";

export const AWARDS = [
  { id: "Q102427", name: "Academy Award for Best Picture" },
  { id: "Q139184", name: "BAFTA Award for Best Film" },
  { id: "Q179808", name: "Palme d'Or" },
  { id: "Q209459", name: "Golden Lion" },
  { id: "Q154590", name: "Golden Bear" },
] as const;

export type Award = {
  id: string;
  name: string;
  status: "won" | "not-recorded" | "unavailable";
};

export const AWARD_BODIES = [
  { id: "academy", name: "Academy Awards" },
  { id: "bafta", name: "BAFTA Film Awards" },
  { id: "cannes", name: "Cannes Film Festival" },
  { id: "venice", name: "Venice Film Festival" },
  { id: "berlin", name: "Berlin Film Festival" },
] as const;

export type AwardBody = typeof AWARD_BODIES[number]["id"];
export type AwardRecognition = {
  body: AwardBody;
  category: string;
  outcome: "won" | "nominated";
  year: number | null;
  recipient: string | null;
  sourceUrl: string;
  legacyAwardId?: string;
  evidence?: string;
};
export type AwardCoverage = {
  version: 1;
  checkedAt: string;
  complete: boolean;
  records: AwardRecognition[];
  aiExtractionVersion?: number;
};

export type MovieMatch = {
  tmdbId: number;
  title: string;
  originalTitle: string;
  year: number | null;
};

export type SearchMetadata = {
  genres: string[];
  castNames: string[];
};

export type Movie = MovieMatch & Partial<SearchMetadata> & {
  formats?: Format[];
  dvdScreenFormat?: DvdScreenFormat | null;
  posterPath?: string | null;
  runtimeMinutes: number | null;
  countries: string[];
  directors: string[];
  actors: { name: string; character: string }[];
  plot: string | null;
  plotShortened: boolean;
  aiPlotSummary?: string;
  aiSummaryVersion?: number;
  aiSummaryFallback?: boolean;
  awards: Award[];
  awardRecognition?: AwardCoverage;
  awardWarning: string | null;
  wikidataId: string | null;
  sourceUrl: string;
  fetchedAt: string;
};

export type CatalogMovie = Movie & {
  id: string;
  libraryId: string;
  savedAt: string;
  notes?: string;
};
