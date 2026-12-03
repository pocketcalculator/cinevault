import type { Movie, MovieMatch } from "./types";
import type { CatalogSearchInfo } from "./catalog-filters";
import type { DvdScreenFormat, Format } from "./formats";

export type ChatReply = {
  sessionId: string;
  text: string;
  matches: MovieMatch[];
  movie: Movie | null;
  confirmationId: string | null;
  saved: boolean;
  suggestedFormat?: Format | null;
  suggestedDvdScreenFormat?: DvdScreenFormat | null;
  catalogSearch?: CatalogSearchInfo;
};
