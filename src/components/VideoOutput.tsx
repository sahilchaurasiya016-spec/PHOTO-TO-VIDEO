import React from 'react';
import { Loader2, AlertTriangle, Plus } from 'lucide-react';
import { SkuItem, CampaignAesthetic } from '../data.js';

type AppState = 'IDLE' | 'GENERATING_PROMPT' | 'GENERATING_VIDEO' | 'VIDEO_READY';
type LogType = 'info' | 'success' | 'warn' | 'error';
interface LogEntry {
  id: string;
  message: string;
  type: LogType;
  image?: string;
}

interface VideoOutputProps {
  appState: AppState;
  videoUrl: string | null;
  logs: LogEntry[];
  selectedSku: SkuItem | null;
  selectedCampaign: CampaignAesthetic | null;
  pacingLabel: string;
}

const logColor = (type: LogType) =>
  type === 'error'
    ? 'text-red-400'
    : type === 'warn'
    ? 'text-amber-300'
    : type === 'success'
    ? 'text-emerald-400'
    : 'text-zinc-400';

const readableError = (raw: string): string => {
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]);
      const message = parsed?.error?.message ?? parsed?.message;
      if (typeof message === 'string' && message.trim()) return message;
    } catch {
      // fall through
    }
  }
  return raw.replace(/^Error:\s*/, '').trim();
};

export function VideoOutput({
  appState,
  videoUrl,
  logs,
  selectedSku,
  selectedCampaign,
  pacingLabel,
}: VideoOutputProps) {
  const generating = appState === 'GENERATING_PROMPT' || appState === 'GENERATING_VIDEO';
  const lastLog = logs[logs.length - 1];
  const recentLogs = logs.slice(-6);
  const hasError = !generating && appState !== 'VIDEO_READY' && lastLog?.type === 'error';

  return (
    <div
      className={`w-full relative flex items-center justify-center rounded-xl overflow-hidden border border-zinc-800/80 bg-zinc-900/35 ${
        hasError ? 'min-h-[280px] py-8 px-6' : 'aspect-video'
      }`}
    >
      {appState === 'VIDEO_READY' && videoUrl ? (
        <video
          // Omni returns audio with no disable flag; mute on playback via ref too.
          ref={(el) => {
            if (el) el.muted = true;
          }}
          src={videoUrl}
          controls
          controlsList="nodownload"
          autoPlay
          loop
          playsInline
          muted
          className="w-full h-full object-contain bg-black"
        />
      ) : generating ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 py-6 overflow-hidden bg-zinc-950/90">
          <Loader2 className="w-8 h-8 text-zinc-300 animate-spin shrink-0" />
          <div className="text-sm font-medium text-zinc-100 shrink-0">
            {appState === 'GENERATING_PROMPT'
              ? 'Directing campaign shot list…'
              : 'Rendering social reel…'}
          </div>
          <div className="w-full max-w-md min-h-0 space-y-1.5 font-mono text-[11px] text-left">
            {recentLogs.map((log) => (
              <div key={log.id} className={logColor(log.type)}>
                <div className="truncate">
                  <span className="text-zinc-600">›</span> {log.message}
                </div>
                {log.image && (
                  <img
                    src={log.image}
                    alt="Reference preview"
                    referrerPolicy="no-referrer"
                    className="mt-2 h-36 md:h-48 w-auto rounded-md border border-zinc-800 bg-zinc-900"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      ) : hasError ? (
        <div className="flex flex-col items-center text-center w-full max-w-md">
          <div className="text-xs font-medium text-zinc-400 mb-3">Render interrupted</div>
          <div className="w-full flex items-start gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-left">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-400" />
            <p className="text-xs leading-relaxed text-red-200 break-words">
              {readableError(lastLog.message)}
            </p>
          </div>
        </div>
      ) : selectedSku && selectedCampaign ? (
        <div className="w-full h-full grid grid-cols-2 relative">
          <div className="relative h-full bg-zinc-200 overflow-hidden">
            <img
              src={selectedSku.imageUrl}
              alt={selectedSku.name}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
            <div className="absolute bottom-0 inset-x-0 p-4 md:p-5">
              <div className="text-[11px] font-mono tabular-nums text-zinc-300">
                {selectedSku.sku} · {selectedSku.category}
              </div>
              <div className="text-sm md:text-base font-semibold text-white mt-0.5">
                {selectedSku.name}
              </div>
            </div>
          </div>

          <div className="relative h-full bg-zinc-900 overflow-hidden border-l border-zinc-800/80">
            <img
              src={selectedCampaign.imageUrl}
              alt={selectedCampaign.name}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
            <div className="absolute bottom-0 inset-x-0 p-4 md:p-5">
              <div className="text-[11px] text-zinc-300">{selectedCampaign.lighting}</div>
              <div className="text-sm md:text-base font-semibold text-white mt-0.5">
                {selectedCampaign.name}
              </div>
            </div>
          </div>

          <div
            aria-hidden="true"
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-zinc-950/90 text-zinc-100 ring-1 ring-zinc-700 flex items-center justify-center shadow-lg"
          >
            <Plus className="w-4 h-4" />
          </div>

          <div className="sr-only">
            Ready to generate social reel for {selectedSku.name} in {selectedCampaign.name} using{' '}
            {pacingLabel} pacing.
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center text-center px-6 max-w-sm">
          <div className="text-sm font-medium text-zinc-300">Select a SKU and campaign</div>
          <p className="text-xs text-zinc-500 mt-1">
            Pick one of your store SKUs and a signature campaign aesthetic to preview the pairing.
          </p>
        </div>
      )}
    </div>
  );
}