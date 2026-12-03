"use client";

import { useState } from "react";
import Image from "next/image";
import { AWARD_BODIES, type Movie } from "@/lib/types";
import { posterUrl } from "@/lib/film";
import { DVD_SCREEN_FORMAT_LABELS } from "@/lib/formats";

export default function FilmDetails({ movie }: { movie: Movie }) {
  const [failedPoster, setFailedPoster] = useState<string | null>(null);
  const poster = posterUrl(movie.posterPath);
  return (
    <>
      <div className="film-heading">
        {poster && poster !== failedPoster ? (
          <Image className="film-poster" src={poster} alt={`${movie.title} poster`} width={92} height={138} unoptimized onError={() => setFailedPoster(poster)} />
        ) : (
          <div className="film-monogram" aria-hidden="true">{movie.title.slice(0, 1)}</div>
        )}
        <div>
          <p className="eyebrow">Validated film</p>
          <h2>{movie.title}</h2>
          {movie.originalTitle !== movie.title && (
            <p className="muted">Original title: {movie.originalTitle}</p>
          )}
        </div>
      </div>
      <dl className="film-facts">
        <div><dt>Release year</dt><dd>{movie.year ?? "Not available"}</dd></div>
        <div>
          <dt>Run time</dt>
          <dd>{movie.runtimeMinutes ? `${movie.runtimeMinutes} minutes` : "Not available"}</dd>
        </div>
        <div><dt>Country of origin / production</dt><dd>{movie.countries.join(", ") || "Not available"}</dd></div>
        <div><dt>Director</dt><dd>{movie.directors.join(", ") || "Not available"}</dd></div>
        <div><dt>Genres</dt><dd>{movie.genres?.join(", ") || (movie.genres ? "Not available" : "Not yet loaded")}</dd></div>
        {movie.formats?.includes("dvd") && <div><dt>Presentation</dt><dd>{movie.dvdScreenFormat ? DVD_SCREEN_FORMAT_LABELS[movie.dvdScreenFormat] : "Not recorded"}</dd></div>}
      </dl>
      <section className="detail-section">
        <h3>The story, in one sentence</h3>
        <p className="plot">{movie.aiPlotSummary ?? movie.plot ?? "No plot is available from the source."}</p>
        {movie.aiPlotSummary ? (
          <p className="small muted">AI-generated from the TMDB synopsis (v{movie.aiSummaryVersion}). Review for accuracy.</p>
        ) : movie.plot && (
          <p className="small muted">
            {movie.aiSummaryFallback ? "A validated AI summary was not available; showing the TMDB synopsis excerpt." : "TMDB synopsis excerpt."}
          </p>
        )}
        {!movie.aiPlotSummary && movie.plotShortened && (
          <p className="small muted">The first synopsis sentence was shortened to 29 words.</p>
        )}
      </section>
      <section className="detail-section">
        <h3>Top five billed actors</h3>
        {movie.actors.length ? (
          <ol className="cast">
            {movie.actors.map((actor, index) => (
              <li key={`${actor.name}-${index}`}>
                <span>{actor.name}</span>
                {actor.character && <span className="muted">{actor.character}</span>}
              </li>
            ))}
          </ol>
        ) : <p className="muted">Cast information is not available.</p>}
        {movie.actors.length > 0 && movie.actors.length < 5 && (
          <p className="small muted">The source lists fewer than five actors.</p>
        )}
      </section>
      <section className="detail-section">
        <h3>Awards and nominations</h3>
        {movie.awardRecognition ? AWARD_BODIES.map((body) => {
          const records = movie.awardRecognition!.records.filter((record) => record.body === body.id);
          if (!records.length) return null;
          return (
            <div key={body.id}>
              <h4>{body.name}</h4>
              <ul className="awards">
                {records.map((record, index) => (
                  <li key={index}>
                    <a href={record.sourceUrl} target="_blank" rel="noreferrer">{record.category}</a>
                    <span className={`badge ${record.outcome}`}>
                      {record.outcome === "won" ? "Won" : "Nominated"}{record.year ? ` (${record.year})` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        }) : (
        <ul className="awards">
          {movie.awards.filter((award) => award.status === "won").map((award) => (
            <li key={award.id}>
              <a href={`https://www.wikidata.org/wiki/${award.id}`} target="_blank" rel="noreferrer">
                {award.name}
              </a>
              <span className="badge won">Won</span>
            </li>
          ))}
        </ul>
        )}
      </section>
      <div className="sources small">
        <a href={movie.sourceUrl} target="_blank" rel="noreferrer">Film details on TMDB</a>
        {movie.wikidataId && (
          <a href={`https://www.wikidata.org/wiki/${movie.wikidataId}`} target="_blank" rel="noreferrer">Award record on Wikidata</a>
        )}
      </div>
    </>
  );
}
