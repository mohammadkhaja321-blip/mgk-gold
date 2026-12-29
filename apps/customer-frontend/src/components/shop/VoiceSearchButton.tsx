"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export default function VoiceSearchButton({
  onTranscript,
  lang = "en-IN",
  className = "",
  label = "Voice search",
}: {
  onTranscript: (text: string) => void;
  lang?: string;
  className?: string;
  label?: string;
}) {
  const [listening, setListening] = useState(false);
  const [feedback, setFeedback] = useState("");
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      try {
        recRef.current?.abort();
      } catch {
        // ignore cleanup abort errors
      }
    };
  }, []);

  function showFeedback(msg: string, ms = 3200) {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    setFeedback(msg);
    feedbackTimerRef.current = setTimeout(() => setFeedback(""), ms);
  }

  function toggle(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();

    const Ctor = getSpeechCtor();
    if (!Ctor) {
      showFeedback("Voice search is not supported in this browser. Try Chrome or Edge.");
      return;
    }

    if (listening) {
      try {
        recRef.current?.stop();
      } catch {
        setListening(false);
      }
      return;
    }

    try {
      const rec = new Ctor();
      rec.continuous = false;
      rec.interimResults = false;
      rec.lang = lang;

      rec.onstart = () => {
        setListening(true);
        setFeedback("");
      };
      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim() || "";
        if (transcript) {
          onTranscript(transcript);
        }
      };
      rec.onerror = (event) => {
        setListening(false);
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          showFeedback("Microphone permission denied. Enable mic access in browser settings.");
        } else if (event.error === "no-speech") {
          showFeedback("No speech detected. Tap the mic and speak clearly.");
        } else if (event.error !== "aborted") {
          showFeedback("Voice input failed. Please type your search instead.");
        }
      };
      rec.onend = () => {
        setListening(false);
      };

      recRef.current = rec;
      rec.start();
    } catch {
      setListening(false);
      showFeedback("Could not start microphone. Please try again.");
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-label={listening ? "Stop voice input" : label}
        title={listening ? "Listening… tap to stop" : label}
        className={`mgk-voice-btn ${listening ? "is-listening" : ""} ${className}`}
      >
        {listening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
      </button>

      {listening && (
        <div
          role="status"
          aria-live="polite"
          className="absolute right-0 top-full mt-2 z-50 flex items-center gap-2 rounded-xl border border-gold-300 bg-white px-3 py-2 text-xs font-medium text-charcoal-800 shadow-lg whitespace-nowrap"
        >
          <span className="inline-block h-2 w-2 rounded-full bg-red-500 animate-pulse" />
          Listening… speak now
        </div>
      )}

      {!listening && feedback && (
        <div
          role="alert"
          className="absolute right-0 top-full mt-2 z-50 max-w-[260px] rounded-xl border border-burgundy-200 bg-burgundy-50 px-3 py-2 text-xs text-burgundy-700 shadow-lg"
        >
          {feedback}
        </div>
      )}
    </>
  );
}
