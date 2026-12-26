import { useEffect, useRef, useState } from "react";
import {
  CloudRain,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  Wind,
} from "lucide-react";
import { ToolTraceList } from "./ToolTraceCard";
import type { ChatMessage, SuggestionsResponse, User } from "../api";

// Simple inline markdown-ish renderer for bold, code, and bullets
function renderFormattedText(text: string) {
  const lines = text.split("\n");
  return lines.map((line, i) => {
    const trimmed = line.trim();
    const isBullet = /^[-*•]\s+/.test(trimmed);
    const content = isBullet ? trimmed.replace(/^[-*•]\s+/, "") : line;

    const parts = content.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, j) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={j} className="font-bold text-stone-900">{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code key={j} className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[11px] text-orange-700">
            {part.slice(1, -1)}
          </code>
        );
      }
      return <span key={j}>{part}</span>;
    });

    if (isBullet) {
      return (
        <div key={i} className="flex items-start gap-2 pl-1 my-0.5">
          <span className="mt-2 h-1.5 w-1.5 rounded-full bg-[#fc8019] shrink-0" />
          <span>{parts}</span>
        </div>
      );
    }
    if (!trimmed) return <div key={i} className="h-2" />;
    return <p key={i} className="leading-relaxed">{parts}</p>;
  });
}

export function ChatPanel({
  user,
  messages,
  sending,
  suggestions,
  weather,
  onWeatherChange,
  onSend,
  onClearChat,
  voiceReply,
  onToggleVoiceReply,
  providerLabel,
}: {
  user: User;
  messages: ChatMessage[];
  sending: boolean;
  suggestions: SuggestionsResponse | null;
  weather: string;
  onWeatherChange: (w: string) => void;
  onSend: (text: string) => void;
  onClearChat: () => void;
  voiceReply: boolean;
  onToggleVoiceReply: () => void;
  providerLabel: string | null;
}) {
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const submit = (text?: string) => {
    const val = (text ?? input).trim();
    if (!val || sending) return;
    setInput("");
    onSend(val);
  };

  const toggleVoiceInput = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      alert("Voice input isn't supported in this browser. Try Chrome or Edge.");
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <div className="flex flex-col h-full min-w-0 bg-white rounded-2xl border border-stone-200/80 shadow-xs overflow-hidden">
      {/* Chat header */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-3 border-b border-stone-100 bg-stone-50/60 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 shrink-0 rounded-xl bg-gradient-to-br from-[#fc8019] to-[#e45c00] text-white flex items-center justify-center shadow-xs">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-stone-900 leading-tight truncate">Genie Assistant</div>
            <div className="text-[10px] text-stone-500 truncate">
              MCP Tools Active{providerLabel ? ` · ${providerLabel}` : ""}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Weather context toggle (bonus) */}
          <div className="hidden sm:flex items-center bg-white border border-stone-200 rounded-lg p-0.5 text-[10px]">
            {[
              { id: "pleasant", icon: Wind, label: "Nice" },
              { id: "rainy", icon: CloudRain, label: "Rain" },
              { id: "hot", icon: Sun, label: "Hot" },
            ].map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => onWeatherChange(id)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium cursor-pointer transition ${
                  weather === id ? "bg-orange-100 text-orange-800" : "text-stone-500 hover:text-stone-700"
                }`}
              >
                <Icon className="h-3 w-3" />
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleVoiceReply}
            title={voiceReply ? "Mute spoken replies" : "Read replies aloud"}
            className={`p-1.5 rounded-lg border text-xs cursor-pointer transition ${
              voiceReply
                ? "bg-orange-50 border-orange-200 text-[#fc8019]"
                : "bg-white border-stone-200 text-stone-400 hover:text-stone-600"
            }`}
          >
            {voiceReply ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onClearChat}
            title="New conversation"
            className="p-1.5 rounded-lg border border-stone-200 bg-white text-stone-400 hover:text-rose-600 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-4">
        {messages.length === 0 && (
          <div className="max-w-lg mx-auto text-center py-8 space-y-5">
            <div className="h-14 w-14 mx-auto rounded-2xl bg-gradient-to-br from-orange-100 to-amber-50 text-[#fc8019] flex items-center justify-center shadow-inner">
              <Sparkles className="h-7 w-7" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-stone-900">
                {suggestions?.greeting ?? `Hi ${user.name.split(" ")[0]}! What are you craving?`}
              </h2>
              <p className="text-xs text-stone-500 mt-1">
                Try English, Hinglish, or voice! Guardrails enforce{" "}
                <span className="font-semibold text-stone-700">{user.diet}</span>
                {user.allergens.length > 0 && (
                  <>
                    {" "}and block{" "}
                    <span className="font-semibold text-rose-600">
                      {user.allergens.join(", ")}
                    </span>
                  </>
                )}{" "}
                automatically in code.
              </p>
            </div>

            {suggestions?.chips && (
              <div className="flex flex-wrap justify-center gap-2">
                {suggestions.chips.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => submit(chip.prompt)}
                    className="rounded-full border border-orange-200 bg-orange-50/70 hover:bg-orange-100 px-3.5 py-1.5 text-xs font-semibold text-orange-900 transition cursor-pointer"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div className={`max-w-[88%] ${msg.role === "user" ? "" : "w-full max-w-[88%]"}`}>
              {msg.role === "assistant" && msg.traces && msg.traces.length > 0 && (
                <ToolTraceList traces={msg.traces} />
              )}
              <div
                className={`rounded-2xl px-4 py-3 text-sm ${
                  msg.role === "user"
                    ? "bg-[#fc8019] text-white font-medium rounded-br-md shadow-xs"
                    : "bg-[#faf8f5] border border-stone-200/80 text-stone-800 rounded-bl-md"
                }`}
              >
                {msg.role === "user" ? (
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                ) : msg.content ? (
                  <div className="text-[13px] space-y-0.5">{renderFormattedText(msg.content)}</div>
                ) : msg.streaming ? (
                  <div className="flex items-center gap-1 py-1">
                    <span className="h-2 w-2 rounded-full bg-[#fc8019] typing-dot" />
                    <span className="h-2 w-2 rounded-full bg-[#fc8019] typing-dot" />
                    <span className="h-2 w-2 rounded-full bg-[#fc8019] typing-dot" />
                  </div>
                ) : null}
              </div>
              {msg.role === "assistant" && msg.usage && msg.usage.total_tokens > 0 && (
                <div className="mt-1 px-1 text-[10px] text-stone-400 flex items-center gap-2">
                  <span>{msg.usage.total_tokens} tokens</span>
                  <span>·</span>
                  <span>${msg.usage.estimated_cost_usd.toFixed(5)}</span>
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Quick follow-up chips when preview is active */}
      {messages.length > 0 && (
        <div className="px-4 py-2 border-t border-stone-100 bg-stone-50/40 flex gap-1.5 overflow-x-auto">
          {["Yes, confirm and place order", "Make it two", "Swap for something less spicy", "No, cancel it"].map((q) => (
            <button
              key={q}
              type="button"
              disabled={sending}
              onClick={() => submit(q)}
              className="shrink-0 rounded-full border border-stone-200 bg-white hover:border-[#fc8019] hover:text-[#fc8019] px-3 py-1 text-[11px] font-semibold text-stone-600 transition cursor-pointer disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="p-3 border-t border-stone-200/80 bg-white flex items-center gap-2"
      >
        <button
          type="button"
          onClick={toggleVoiceInput}
          title={listening ? "Stop voice input" : "Speak your order"}
          className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 transition cursor-pointer ${
            listening
              ? "bg-rose-500 text-white animate-pulse"
              : "bg-stone-100 text-stone-600 hover:bg-orange-50 hover:text-[#fc8019]"
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>

        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder='e.g. "spicy veg under ₹300 in 30 mins" or "kuch teekha bhejo"'
          disabled={sending}
          className="flex-1 rounded-xl border border-stone-200 bg-stone-50/60 px-4 py-2.5 text-sm focus:bg-white focus:border-[#fc8019] focus:outline-none focus:ring-2 focus:ring-orange-100"
        />

        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="h-10 px-4 rounded-xl bg-[#fc8019] hover:bg-[#e06706] disabled:opacity-40 text-white font-bold text-sm inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
        >
          <Send className="h-4 w-4" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
}
