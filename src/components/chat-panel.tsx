"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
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

function resizeMessageInput(textarea: HTMLTextAreaElement) {
  if (!textarea.clientWidth) return;
  textarea.style.height = "auto";
  if (textarea.value) textarea.style.height = `${textarea.scrollHeight}px`;
}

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
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const working = busy || preparing;
  const readyToSend = Boolean(draft.trim() || cover);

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
  useLayoutEffect(() => {
    const textarea = messageInput.current;
    if (textarea) resizeMessageInput(textarea);
  }, [draft]);
  useEffect(() => {
    const textarea = messageInput.current;
    if (!textarea) return;
    let width = textarea.clientWidth;
    const observer = new ResizeObserver(() => {
      if (textarea.clientWidth === width) return;
      width = textarea.clientWidth;
      resizeMessageInput(textarea);
    });
    observer.observe(textarea);
    return () => observer.disconnect();
  }, []);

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
      setError(error instanceof Error ? error.message : "Chat failed. Try again.");
      const failedText = action.action === "message" ? action.message : undefined;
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
        <button className="secondary new-chat-button" type="button" aria-label="New chat" title="New chat" disabled={working} onClick={() => void send({ action: "reset" })}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 11a8 8 0 0 0-14-5L3 9" />
            <path d="M3 4v5h5" />
            <path d="M4 13a8 8 0 0 0 14 5l3-3" />
            <path d="M21 20v-5h-5" />
          </svg>
        </button>
      </div>
      <div className="chat-log" ref={log} role="log" aria-label="Conversation" aria-live="polite" aria-relevant="additions">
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
        <label htmlFor="chat-message">Chat with CineVault</label>
        <div className="chat-composer">
          {cover && preview && (
            <div className="chat-attachment">
              <Image className="cover-preview" src={preview} alt="Chat cover photo preview" width={64} height={64} unoptimized />
              <span>{cover.name}</span>
              <button type="button" className="secondary camera-only" disabled={working} onClick={() => cameraInput.current?.click()}>Retake photo</button>
              <button type="button" className="secondary no-camera" disabled={working} onClick={() => fileInput.current?.click()}>Replace photo</button>
              <button type="button" className="secondary" disabled={working} onClick={clearCover}>Remove attachment</button>
            </div>
          )}
          <div className={`chat-composer-row${draft.length ? " typing" : ""}`}>
            <input
              ref={fileInput} id="chat-cover" type="file" accept="image/*" disabled={working} hidden
              onChange={(event) => void chooseCover(event)}
            />
            <input
              ref={cameraInput} id="chat-camera" type="file" accept="image/*" capture="environment" disabled={working} hidden
              onChange={(event) => void chooseCover(event)}
            />
            <button type="button" className="attach-button" aria-label="Attach cover photo" aria-describedby={cover ? "chat-cover-help" : undefined} title="Attach cover photo" disabled={working} onClick={() => fileInput.current?.click()}>
              <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
            <button type="button" className="attach-button camera-only" aria-label="Take cover photo" title="Take cover photo" disabled={working} onClick={() => cameraInput.current?.click()}>
              <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 4h-4L8 7H3v13h18V7h-5z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </button>
            <textarea
              ref={messageInput} id="chat-message" rows={1} value={draft} onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              maxLength={1000} disabled={working} placeholder="Ask about a film or attach a cover..." aria-describedby="chat-keyboard-help"
            />
            <span id="chat-keyboard-help" className="sr-only">Press Enter to send or Shift+Enter for a new line.</span>
            <button className={`send-button${readyToSend ? " ready" : ""}`} disabled={working || !readyToSend} type="submit" aria-label="Send message" title="Send message">
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                {readyToSend
                  ? <path d="M12 19V5m-6 6 6-6 6 6" />
                  : <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-5.5a9 9 0 0 1-.9-4A8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5Z" />}
              </svg>
            </button>
          </div>
        </div>
        {cover && (
          <p id="chat-cover-help" className="small muted">
            Photos up to 20 MB and 50 megapixels are prepared locally as JPEG; HEIC/HEIF requires browser support. The photo is sent to Azure only when you send, not saved in your catalog; Azure retention policies apply.
            AI can misread the title, medium, or DVD presentation; review its suggestions before saving. Text is shown in chat but not used to identify the photo.
          </p>
        )}
      </form>
    </section>
  );
}
