"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import Image from "next/image";
import { api } from "@/lib/client-api";
import { prepareCover } from "@/lib/cover-image";
import type { ChatReply } from "@/lib/chat-types";
import FilmDetails from "./film-details";
import { incompleteSearchWarning } from "@/lib/catalog-filters";
import { DVD_SCREEN_FORMAT_LABELS, FORMAT_LABELS, type DvdScreenFormat, type Format } from "@/lib/formats";
import FormatSelector from "./format-selector";
import DvdScreenFormatSelector from "./dvd-screen-format-selector";

type Message = { role: "user"; text: string } | { role: "assistant"; text: string; reply: ChatReply };

function ReviewFormats({ reply, disabled, onConfirm }: {
  reply: ChatReply;
  disabled: boolean;
  onConfirm: (formats: Format[], dvdScreenFormat: DvdScreenFormat | null) => void;
}) {
  const [formats, setFormats] = useState<Format[]>(reply.suggestedFormat ? [reply.suggestedFormat] : []);
  const [dvdScreenFormat, setDvdScreenFormat] = useState<DvdScreenFormat | null>(reply.suggestedDvdScreenFormat ?? null);
  return (
    <>
      {reply.suggestedFormat && <p className="small muted">AI suggests {FORMAT_LABELS[reply.suggestedFormat]}; verify or change the format.</p>}
      <FormatSelector value={formats} onChange={setFormats} disabled={disabled} />
      {formats.includes("dvd") && (
        <>
          {reply.suggestedDvdScreenFormat && <p className="small muted">AI suggests DVD presentation: {DVD_SCREEN_FORMAT_LABELS[reply.suggestedDvdScreenFormat]}; verify or change it.</p>}
          <DvdScreenFormatSelector value={dvdScreenFormat} onChange={setDvdScreenFormat} disabled={disabled} />
        </>
      )}
      <button className="save-button" disabled={disabled || !formats.length} onClick={() => onConfirm(formats, formats.includes("dvd") ? dvdScreenFormat : null)}>
        Confirm add {reply.movie!.title} ({reply.movie!.year ?? "year unknown"})
      </button>
    </>
  );
}

export default function ChatPanel({ onSaved }: {
  onSaved: () => Promise<void>;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [sessionId, setSessionId] = useState<string>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeReply, setActiveReply] = useState<ChatReply | null>(null);
  const [cover, setCover] = useState<{ name: string; image: Blob } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [preview, setPreview] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const working = busy || preparing;

  function clearCover() {
    setCover(null);
    setPreview("");
    if (fileInput.current) fileInput.current.value = "";
    if (cameraInput.current) cameraInput.current.value = "";
  }

  async function chooseCover(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || working) return;
    setError("");
    setPreparing(true);
    try {
      const image = await prepareCover(file);
      setCover({ name: file.name, image });
      setPreview(URL.createObjectURL(image));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Choose a valid cover photo.");
    } finally {
      setPreparing(false);
    }
  }

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, busy]);

  async function send(action: Record<string, unknown>, userText?: string) {
    if (working) return;
    setBusy(true);
    setError("");
    setActiveReply(null);
    if (userText) setMessages((current) => [...current, { role: "user" as const, text: userText }].slice(-30));
    try {
      const reply = await api<ChatReply>("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...action, sessionId }),
      });
      setSessionId(reply.sessionId);
      setActiveReply(reply);
      if (action.action === "reset") {
        setMessages([{ role: "assistant", text: reply.text, reply }]);
        setDraft("");
        clearCover();
      } else {
        setMessages((current) => [...current, { role: "assistant" as const, text: reply.text, reply }].slice(-30));
      }
      if (reply.saved) await onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Chat failed. Try again or use Find as film title.");
      const failedText = action.action === "message" ? action.message :
        action.action === "lookup" || action.action === "ownership" ? action.title : undefined;
      if (typeof failedText === "string") {
        setDraft(failedText);
      }
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if (working || (!message && !cover)) return;
    if (cover) {
      void identify(message);
      return;
    }
    setDraft("");
    void send({ action: "message", message }, message);
  }

  function directTitle(action: "lookup" | "ownership") {
    const title = draft.trim();
    if (!title || working) return;
    clearCover();
    setDraft("");
    void send({ action, title }, `${action === "lookup" ? "Find film" : "Check my catalog"}: ${title}`);
  }

  async function identify(message: string) {
    if (!cover || working) return;
    setBusy(true);
    setError("");
    setActiveReply(null);
    try {
      const image = cover.image;
      const identified = await api<{ title: string; format: Format | null; dvdScreenFormat: DvdScreenFormat | null }>("/api/movies/identify", {
        method: "POST", headers: { "Content-Type": image.type }, body: image,
      });
      if (!message) setDraft(identified.title);
      const reply = await api<ChatReply>("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cover", sessionId, title: identified.title, format: identified.format ?? null, dvdScreenFormat: identified.dvdScreenFormat ?? null }),
      });
      setSessionId(reply.sessionId);
      setActiveReply(reply);
      setDraft("");
      setMessages((current) => [...current,
        { role: "user" as const, text: message ? `${message}\n[Cover photo attached]` : "Identify the movie on my cover photo." },
        { role: "assistant" as const, text: reply.text, reply },
      ].slice(-30));
      clearCover();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not identify this cover. Try another photo or enter the title.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel chat-panel" aria-label="Movie chat">
      <div className="section-heading">
        <div><p className="eyebrow">Your collection, in conversation</p><h2>Talk film.</h2></div>
        <button className="secondary" disabled={working} onClick={() => void send({ action: "reset" })}>New chat</button>
      </div>
      <p className="small muted">
        Try: Do I own Interstellar? Or: Show 90s sci-fi in my catalog with major wins. Chat uses paid Azure AI and sends your messages and relevant film/catalog results to Azure.
        History is temporary; reload to leave it behind. Enter only a film title to search TMDB or check your catalog directly without conversational AI. Fresh film details may make up to two additional paid Azure requests for an AI plot summary; saved films are not regenerated.
      </p>
      <div className="chat-log" ref={log} role="log" aria-label="Conversation" aria-live="polite" aria-relevant="additions">
        {!messages.length && <p className="muted">Enter a title, ask about a film, or upload one cover. Nothing is added until you click Confirm add.</p>}
        {messages.map((message, index) => (
          <article className={`chat-message ${message.role}`} key={index}>
            <p className="eyebrow">{message.role === "user" ? "You" : "CineVault"}</p>
            <p className="chat-text">{message.text}</p>
            {message.role === "assistant" && message.reply.catalogSearch && (
              <>
                <p className="small muted">
                  {message.reply.catalogSearch.total} saved films match.
                  {message.reply.catalogSearch.total > message.reply.matches.length && ` Showing the first ${message.reply.matches.length}; refine your filters to see others.`}
                </p>
                {message.reply.catalogSearch.unknownCount > 0 && (
                  <p className="notice warning">{incompleteSearchWarning(message.reply.catalogSearch.unknownCount)}</p>
                )}
              </>
            )}
            {message.role === "assistant" && message.reply.matches.length > 0 && !(message.reply.movie && message.reply.matches.length === 1) && (
              <ul className="matches">
                {message.reply.matches.map((movie) => (
                  <li key={movie.tmdbId}>
                    <button
                      className="secondary"
                      disabled={working || activeReply !== message.reply}
                      onClick={() => void send({ action: "select", tmdbId: movie.tmdbId }, `Review ${movie.title} (${movie.year ?? "year unknown"}).`)}
                    >
                      {movie.title} ({movie.year ?? "year unknown"})
                      {movie.originalTitle !== movie.title && ` / ${movie.originalTitle}`}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {message.role === "assistant" && message.reply.movie && (
              <section className="chat-film" aria-label="Chat film details">
                <FilmDetails movie={message.reply.movie} />
                {message.reply.saved ? (
                  <p className="notice success">In your catalog{message.reply.movie.formats?.length ? `: ${message.reply.movie.formats.map((format) => FORMAT_LABELS[format]).join(", ")}` : "; format not recorded"}. Update formats in My catalog.</p>
                ) : message.reply.confirmationId && (
                  <ReviewFormats reply={message.reply} disabled={working || activeReply !== message.reply} onConfirm={(formats, dvdScreenFormat) =>
                    void send({ action: "confirm", confirmationId: message.reply.confirmationId, formats, dvdScreenFormat }, `Confirm add ${message.reply.movie!.title} (${message.reply.movie!.year ?? "year unknown"}).`)
                  } />
                )}
              </section>
            )}
          </article>
        ))}
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {preparing && <p className="working" role="status">Preparing your photo on this device. Nothing is uploaded until Send.</p>}
      {busy && <p className="working" role="status">Checking your film request...</p>}
      <form className="search-form chat-form" onSubmit={submit}>
        <label htmlFor="chat-message">Message CineVault</label>
        <div className="chat-composer">
          {cover && preview && (
            <div className="chat-attachment">
              <Image className="cover-preview" src={preview} alt="Chat cover photo preview" width={64} height={64} unoptimized />
              <span>{cover.name}</span>
              <button type="button" className="secondary" disabled={working} onClick={() => cameraInput.current?.click()}>Retake photo</button>
              <button type="button" className="secondary" disabled={working} onClick={clearCover}>Remove attachment</button>
            </div>
          )}
          <div className="chat-composer-row">
            <input
              ref={fileInput} id="chat-cover" type="file" accept="image/*" disabled={working} hidden
              onChange={(event) => void chooseCover(event)}
            />
            <input
              ref={cameraInput} id="chat-camera" type="file" accept="image/*" capture="environment" disabled={working} hidden
              onChange={(event) => void chooseCover(event)}
            />
            <button type="button" className="attach-button" aria-label="Take cover photo" title="Take cover photo" disabled={working} onClick={() => cameraInput.current?.click()}>
              <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 4h-4L8 7H3v13h18V7h-5z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </button>
            <button type="button" className="attach-button" aria-label="Attach cover photo" aria-describedby={cover ? "chat-cover-help" : undefined} title="Attach cover photo" disabled={working} onClick={() => fileInput.current?.click()}>
              <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21.4 11.6 12 21a6 6 0 0 1-8.5-8.5l9.9-9.9a4 4 0 0 1 5.7 5.7l-9.9 9.9a2 2 0 0 1-2.8-2.8l9.2-9.2" />
              </svg>
            </button>
            <input id="chat-message" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={1000} disabled={working} autoComplete="off" placeholder="Ask about a film or attach a cover..." />
            <button disabled={working || (!draft.trim() && !cover)} type="submit" aria-label="Send message">Send</button>
          </div>
        </div>
        {cover && (
          <p id="chat-cover-help" className="small muted">
            Photos up to 20 MB and 50 megapixels are prepared locally as JPEG; HEIC/HEIF requires browser support. The photo is sent to Azure only when you send, not saved in your catalog; Azure retention policies apply.
            AI can misread the title, medium, or DVD presentation; review its suggestions before saving. Text is shown in chat but not used to identify the photo. Direct title actions remove the attachment.
          </p>
        )}
        <div className="direct-title-actions">
          <button className="secondary" disabled={working || !draft.trim()} type="button" onClick={() => directTitle("lookup")}>Find as film title</button>
          <button className="secondary" disabled={working || !draft.trim()} type="button" onClick={() => directTitle("ownership")}>Check my catalog</button>
        </div>
      </form>
    </section>
  );
}
