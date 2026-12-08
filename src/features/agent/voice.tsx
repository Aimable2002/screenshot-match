import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, PhoneOff, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Mascot } from "./brand";
import type { VoiceState } from "./models";
export function VoicePanel({
  onClose,
  onInterrupt,
  onMessage,
}: {
  onClose: () => void;
  onInterrupt: () => void;
  onMessage: (user: string, reply: string) => void;
}) {
  const [state, setState] = useState<VoiceState>("Connecting");
  const [muted, setMuted] = useState(false);
  const [input, setInput] = useState("Let’s focus on weekday customers instead.");
  const [interrupted, setInterrupted] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    const t = setTimeout(() => setState("Listening"), 900);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const token = generation.current;
    let t: ReturnType<typeof setTimeout> | undefined;
    if (state === "Thinking")
      t = setTimeout(() => {
        if (token === generation.current) setState("Speaking");
      }, 1200);
    if (state === "Speaking")
      t = setTimeout(() => {
        if (token === generation.current) setState("Listening");
      }, 6000);
    if (state === "Interrupted") t = setTimeout(() => setState("Listening"), 700);
    if (state === "Reconnecting")
      t = setTimeout(() => setState(muted ? "Muted" : "Listening"), 1200);
    return () => {
      if (t) clearTimeout(t);
    };
  }, [state, muted]);
  const speak = () => {
    if (!input.trim() || muted) return;
    generation.current += 1;
    setInterrupted(false);
    setState("Thinking");
    onMessage(
      input,
      "Let’s focus on nearby weekday customers. I recommend a small coffee-and-flowers experiment before increasing the budget.",
    );
  };
  const interrupt = () => {
    generation.current += 1;
    setInterrupted(true);
    onInterrupt();
    setState("Interrupted");
  };
  const end = () => {
    generation.current += 1;
    setState("Ended");
  };
  return (
    <div className="modal-backdrop">
      <section
        className="modal-panel voice-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Live voice simulation"
      >
        <div className="modal-heading">
          <span className="demo-badge">VOICE PREVIEW · SIMULATED</span>
          <Button variant="ghost" size="icon" aria-label="Close voice preview" onClick={onClose}>
            <X />
          </Button>
        </div>
        <Mascot />
        <div className="voice-status" aria-live="polite">
          {state === "Listening"
            ? "I’m listening."
            : state === "Speaking"
              ? "Let’s grow together."
              : state === "Thinking"
                ? "Thinking it through…"
                : state === "Interrupted"
                  ? "You have my attention."
                  : state === "Ended"
                    ? "Talk again soon."
                    : `${state}…`}
        </div>
        <div className="response-meta mt-2">{state}</div>
        <div
          className={`voice-wave ${muted || state === "Ended" ? "muted" : ""}`}
          aria-hidden="true"
        >
          {Array.from({ length: 17 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
        <p className="voice-description">
          {interrupted
            ? "Previous response cancelled. Listening for your next thought."
            : "A simulated two-way conversation. Your microphone is not being recorded and no audio service is connected."}
        </p>
        {state !== "Ended" ? (
          <>
            <div className="voice-controls">
              <Button
                variant="outline"
                size="icon"
                aria-label={muted ? "Unmute microphone" : "Mute microphone"}
                title={muted ? "Unmute microphone" : "Mute microphone"}
                onClick={() => {
                  generation.current += 1;
                  setMuted(!muted);
                  setState(muted ? "Listening" : "Muted");
                }}
              >
                {muted ? <MicOff /> : <Mic />}
              </Button>
              <Button
                variant="destructive"
                size="icon"
                aria-label="End voice conversation"
                title="End conversation"
                onClick={end}
              >
                <PhoneOff />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Simulate reconnection"
                title="Simulate reconnection"
                onClick={() => {
                  generation.current += 1;
                  setState("Reconnecting");
                }}
              >
                <RefreshCw />
              </Button>
            </div>
            <div className="voice-simulation">
              <label className="form-label" htmlFor="voice-text">
                Simulated spoken message
              </label>
              <input
                id="voice-text"
                className="field"
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
              <div className="choice-row justify-center">
                {state === "Speaking" ? (
                  <Button variant="outline" size="sm" onClick={interrupt}>
                    Interrupt Kaliza
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={muted || state === "Thinking" || state === "Connecting"}
                    onClick={speak}
                  >
                    <Mic />
                    Speak in preview
                  </Button>
                )}
              </div>
            </div>
          </>
        ) : (
          <Button onClick={onClose}>Return to conversation</Button>
        )}
      </section>
    </div>
  );
}
