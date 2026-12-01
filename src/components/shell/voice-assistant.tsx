"use client";

import { ArrowUp, Loader2, Mic, Play, Square, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { SekaniMark } from "@/components/agents/sekani-mark";
import { ToolCallList } from "@/components/agents/tool-call-list";
import type { RunResult, ToolCall } from "@/components/agents/types";
import { Alert } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/client/api";

type Phase = "idle" | "requesting" | "listening" | "transcribing" | "thinking" | "speaking";

const PHASE_TEXT: Record<Phase, string> = {
  idle: "Press the microphone and speak, or type below.",
  requesting: "Asking for your microphone...",
  listening: "Listening. It stops when you stop talking.",
  transcribing: "Turning your speech into text...",
  thinking: "Working on it...",
  speaking: "Speaking the reply...",
};

// Quiet room noise sits well under this; speech goes well over it. Measured as average distance from silence, 0 to 1.
const SPEECH_LEVEL = 0.03;
const SILENCE_TO_STOP_MS = 1500;
const NOTHING_SAID_MS = 8000;
const MAX_RECORDING_MS = 30000;

function recorderType() {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((type) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) ?? "";
}

/** Records one thing at a time, only after a press. The microphone is released as soon as each recording ends. */
export function VoiceAssistant({ agentKey = "operations" }: { agentKey?: string }) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [transcript, setTranscript] = useState<string | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  const [calls, setCalls] = useState<ToolCall[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [spoken, setSpoken] = useState(true);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const conversation = useRef<string | undefined>(undefined);
  const stopRecording = useRef<(() => void) | null>(null);
  const cancelled = useRef(false);
  const player = useRef<HTMLAudioElement | null>(null);

  const stopPlayback = useCallback(() => {
    player.current?.pause();
    setPhase((current) => (current === "speaking" ? "idle" : current));
  }, []);

  const play = useCallback(async (url: string) => {
    const audio = player.current ?? new Audio();
    player.current = audio;
    audio.src = url;
    audio.onended = () => setPhase((current) => (current === "speaking" ? "idle" : current));
    setPhase("speaking");
    await audio.play().catch(() => {
      setPhase("idle");
      setError("The browser would not play the reply. Press play to hear it.");
    });
  }, []);

  // Releases everything if the person leaves the page mid-recording.
  // Strict Mode unmounts and remounts once, so the flag has to be cleared on mount as well.
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
      stopRecording.current?.();
      player.current?.pause();
    };
  }, []);
  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl); }, [audioUrl]);

  async function ask(text: string, source: "VOICE" | "CHAT") {
    setPhase("thinking");
    setReply(null);
    setCalls([]);
    setAudioUrl(null);
    const run = await api<RunResult>(`/api/v1/agents/${agentKey}/runs`, { method: "POST", body: { message: text, conversationId: conversation.current, source } });
    conversation.current = run.conversationId;
    setReply(run.output ?? "");
    setCalls(run.toolCalls);
    if (spoken && source === "VOICE" && run.output) {
      const response = await fetch("/api/v1/voice/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: run.output.slice(0, 4000) }) });
      if (!response.ok) {
        const json = await response.json().catch(() => null);
        throw new ApiError(json?.error?.code ?? "error", `The reply is on screen, but could not be spoken: ${json?.error?.message ?? "Something went wrong"}`);
      }
      const url = URL.createObjectURL(await response.blob());
      setAudioUrl(url);
      await play(url);
    } else {
      setPhase("idle");
    }
  }

  async function handleRecording(blob: Blob) {
    setPhase("transcribing");
    try {
      const form = new FormData();
      form.set("file", new File([blob], "speech", { type: blob.type }));
      const { text } = await api<{ text: string }>("/api/v1/voice/transcribe", { method: "POST", form });
      if (!text) {
        setError("Nothing was heard. Try again, or type below.");
        setPhase("idle");
        return;
      }
      setTranscript(text);
      await ask(text, "VOICE");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setPhase("idle");
    }
  }

  async function startListening() {
    setError(null);
    stopPlayback();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser cannot record audio. Type below instead.");
      return;
    }
    setPhase("requesting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      setError(denied ? "Microphone access is blocked. Allow it in your browser's site settings, or type below." : "No microphone could be opened. Type below instead.");
      setPhase("idle");
      return;
    }

    const type = recorderType();
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const startedAt = Date.now();
    let lastSpeech = 0;
    let frame = 0;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(frame);
      clearInterval(fallback);
      if (recorder.state !== "inactive") recorder.stop();
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
      stopRecording.current = null;
    };
    stopRecording.current = finish;

    // Voice activity detection: stop after a pause once someone has spoken, or if nobody speaks at all.
    const check = () => {
      if (finished) return;
      analyser.getByteTimeDomainData(samples);
      const level = samples.reduce((sum, sample) => sum + Math.abs(sample - 128), 0) / samples.length / 128;
      const now = Date.now();
      if (level > SPEECH_LEVEL) lastSpeech = now;
      if ((lastSpeech && now - lastSpeech > SILENCE_TO_STOP_MS) || (!lastSpeech && now - startedAt > NOTHING_SAID_MS) || now - startedAt > MAX_RECORDING_MS) finish();
    };
    const tick = () => { check(); if (!finished) frame = requestAnimationFrame(tick); };
    // Animation frames stop in a background tab, so this keeps the time limits true there.
    const fallback = setInterval(check, 500);
    frame = requestAnimationFrame(tick);

    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    recorder.onstop = () => {
      if (cancelled.current) return;
      const blob = new Blob(chunks, { type: recorder.mimeType || type });
      if (blob.size === 0) {
        setError("Nothing was recorded. Try again, or type below.");
        setPhase("idle");
        return;
      }
      void handleRecording(blob);
    };
    recorder.start();
    setPhase("listening");
  }

  async function submitTyped(event: FormEvent) {
    event.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped("");
    setError(null);
    setTranscript(text);
    try {
      await ask(text, "CHAT");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setPhase("idle");
    }
  }

  const busy = phase === "requesting" || phase === "transcribing" || phase === "thinking";

  return (
    <div className="pointer-events-none fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 flex flex-col items-end gap-2">
      {open && (
        <section aria-label="Sekani voice" data-testid="voice-panel" className="pointer-events-auto max-h-[75dvh] w-[calc(100vw-2rem)] max-w-sm space-y-4 overflow-y-auto rounded-3xl border bg-card p-4 shadow-xl">
          <div className="flex items-center gap-3">
            <SekaniMark className="size-9" />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">Sekani</h2>
              <p className="text-xs text-muted-foreground">Voice</p>
            </div>
            <Button size="icon" variant="ghost" className="rounded-full" aria-label={spoken ? "Turn spoken replies off" : "Turn spoken replies on"} aria-pressed={spoken} onClick={() => { setSpoken(!spoken); if (spoken) stopPlayback(); }}>
              {spoken ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
            </Button>
            <Button size="icon" variant="ghost" className="rounded-full" aria-label="Close Sekani" onClick={() => setOpen(false)}><X className="size-4" /></Button>
          </div>

          <div className="flex flex-col items-center gap-3 py-2">
            <div className="flex items-center gap-2">
              {phase === "listening"
                ? <Button size="icon" variant="destructive" aria-label="Stop recording" className="size-16 rounded-full ring-4 ring-destructive/25 motion-safe:animate-pulse" onClick={() => stopRecording.current?.()}><Square className="size-6" /></Button>
                : <Button size="icon" aria-label="Start talking" className="size-16 rounded-full" disabled={busy} onClick={startListening}>{busy ? <Loader2 className="size-6 animate-spin" /> : <Mic className="size-6" />}</Button>}
              {phase === "speaking" && <Button variant="outline" className="gap-2 rounded-full" onClick={stopPlayback}><Square className="size-4" /> Stop</Button>}
              {phase !== "speaking" && audioUrl && <Button variant="outline" className="gap-2 rounded-full" onClick={() => play(audioUrl)}><Play className="size-4" /> Replay</Button>}
            </div>
            <p role="status" className="text-center text-xs text-muted-foreground" data-testid="voice-status">{PHASE_TEXT[phase]}</p>
          </div>

          {error && <Alert>{error}</Alert>}
          {transcript && (
            <div className="ml-8 flex justify-end">
              <p className="rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground" data-testid="voice-transcript">{transcript}</p>
            </div>
          )}
          {reply !== null && (
            <div className="mr-8 rounded-2xl rounded-tl-md bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap" data-testid="voice-reply">{reply}</div>
          )}
          <ToolCallList calls={calls} onChanged={(id, status, callError) => setCalls((current) => current.map((call) => call.id === id ? { ...call, status, error: callError } : call))} />
          <form onSubmit={submitTyped} className="flex items-center gap-2 rounded-full border border-input bg-background p-1 pl-1.5 focus-within:ring-2 focus-within:ring-ring/50">
            <Input aria-label="Type instead of speaking" placeholder="Or type here" className="h-8 border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent" value={typed} maxLength={4000} onChange={(event) => setTyped(event.target.value)} />
            <Button type="submit" size="icon" aria-label="Send" className="size-8 shrink-0 rounded-full" disabled={busy || !typed.trim()}><ArrowUp className="size-4" /></Button>
          </form>
        </section>
      )}
      <Button size="icon" className="pointer-events-auto size-12 rounded-full shadow-lg" aria-label={open ? "Hide Sekani" : "Talk to Sekani"} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="voice-toggle">
        <Mic className="size-5" />
      </Button>
    </div>
  );
}
