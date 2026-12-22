import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Loader2, ArrowRight, ChevronRight, Download, RotateCcw } from 'lucide-react';
import {
  SkuItem,
  CampaignAesthetic,
  DEFAULT_SKUS,
  DEFAULT_CAMPAIGNS,
  REEL_PACING_PRESETS,
  loadStoredSkus,
  saveStoredSkus,
  loadStoredCampaigns,
  saveStoredCampaigns,
  clearStoredCatalog,
  getClientId,
} from './data.js';
import { SkuCatalogGrid, CampaignAestheticsGrid } from './components/CatalogSection.js';
import { AssetEditorModal, EditorMode } from './components/AssetEditorModal.js';
import { VideoOutput } from './components/VideoOutput.js';
import { ScrollRow } from './components/ScrollRow.js';
import { toInlineImages } from './images.js';

type LogType = 'info' | 'success' | 'warn' | 'error';
type AppState = 'IDLE' | 'GENERATING_PROMPT' | 'GENERATING_VIDEO' | 'VIDEO_READY';

interface VideoVersion {
  label: string;
  interactionId: string;
  videoUrl: string;
  prompt: string;
}

export default function App() {
  const [skus, setSkus] = useState<SkuItem[]>(() => loadStoredSkus());
  const [campaigns, setCampaigns] = useState<CampaignAesthetic[]>(() => loadStoredCampaigns());
  const [hasCustomCatalog, setHasCustomCatalog] = useState(false);

  const [selectedSkuId, setSelectedSkuId] = useState<string | null>(() => loadStoredSkus()[0]?.id ?? null);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(
    () => loadStoredCampaigns()[0]?.id ?? null
  );
  const [pacingId, setPacingId] = useState<(typeof REEL_PACING_PRESETS)[number]['id']>('social_hook');
  const [creativeNote, setCreativeNote] = useState('');
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  const [editorMode, setEditorMode] = useState<EditorMode | null>(null);

  const [appState, setAppState] = useState<AppState>('IDLE');
  const [submittedImages, setSubmittedImages] = useState<string[]>([]);

  const [versions, setVersions] = useState<VideoVersion[]>([]);
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null);
  const versionCount = useRef(0);

  const [editOpen, setEditOpen] = useState(false);
  const [editText, setEditText] = useState('');
  const [promptOpen, setPromptOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const [logs, setLogs] = useState<
    { id: string; timestamp: string; message: string; type: LogType; image?: string }[]
  >([]);

  useEffect(() => {
    const skuChanged = JSON.stringify(skus) !== JSON.stringify(DEFAULT_SKUS);
    const campChanged = JSON.stringify(campaigns) !== JSON.stringify(DEFAULT_CAMPAIGNS);
    setHasCustomCatalog(skuChanged || campChanged);
  }, [skus, campaigns]);

  const addLog = (message: string, type: LogType = 'info', image?: string) => {
    setLogs((prev) => [
      ...prev,
      {
        id: Math.random().toString(36).substring(7),
        timestamp: new Date().toISOString().split('T')[1].substring(0, 12),
        message,
        type,
        image,
      },
    ]);
  };

  const selectedSku = skus.find((s) => s.id === selectedSkuId) ?? skus[0] ?? null;
  const selectedCampaign =
    campaigns.find((c) => c.id === selectedCampaignId) ?? campaigns[0] ?? null;
  const selectedPacing =
    REEL_PACING_PRESETS.find((p) => p.id === pacingId) ?? REEL_PACING_PRESETS[0];

  const isGenerating = appState === 'GENERATING_PROMPT' || appState === 'GENERATING_VIDEO';
  const canSubmit = !!selectedSku && !!selectedCampaign && !isGenerating;

  const selected = versions.find((v) => v.label === selectedLabel) ?? null;
  const otherVersions = versions.filter((v) => v.label !== selectedLabel);

  const addVersion = (interactionId: string, blobVideoUrl: string, promptText: string) => {
    const label = `V${++versionCount.current}`;
    setVersions((prev) => [
      ...prev,
      { label, interactionId, videoUrl: blobVideoUrl, prompt: promptText },
    ]);
    setSelectedLabel(label);
  };

  const handleSaveSku = (updated: SkuItem) => {
    setSkus((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      const next = exists ? prev.map((s) => (s.id === updated.id ? updated : s)) : [...prev, updated];
      const ok = saveStoredSkus(next);
      setStorageNotice(
        ok ? null : 'Browser storage is full — changes will remain active for this session.'
      );
      return next;
    });
    setSelectedSkuId(updated.id);
  };

  const handleDeleteSku = (id: string) => {
    setSkus((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((s) => s.id !== id);
      saveStoredSkus(next);
      if (selectedSkuId === id) {
        setSelectedSkuId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleSaveCampaign = (updated: CampaignAesthetic) => {
    setCampaigns((prev) => {
      const next = prev.map((c) => (c.id === updated.id ? updated : c));
      const ok = saveStoredCampaigns(next);
      setStorageNotice(
        ok ? null : 'Browser storage is full — changes will remain active for this session.'
      );
      return next;
    });
    setSelectedCampaignId(updated.id);
  };

  const handleResetCatalog = () => {
    clearStoredCatalog();
    setSkus(DEFAULT_SKUS);
    setCampaigns(DEFAULT_CAMPAIGNS);
    setSelectedSkuId(DEFAULT_SKUS[0].id);
    setSelectedCampaignId(DEFAULT_CAMPAIGNS[0].id);
    setStorageNotice(null);
  };

  const pollVideoStatus = (
    fileId: string,
    interactionId: string,
    promptText: string,
    isInitial: boolean
  ) => {
    addLog('Waiting for video render to complete…', 'warn');
    let lastState = '';
    let attempts = 0;

    const interval = setInterval(async () => {
      attempts += 1;
      if (attempts > 120) {
        clearInterval(interval);
        addLog('Polling timed out waiting for render.', 'error');
        setAppState(isInitial ? 'IDLE' : 'VIDEO_READY');
        return;
      }
      try {
        const res = await fetch(`/api/file-status/${encodeURIComponent(fileId)}`, {
          headers: { 'x-client-id': getClientId() },
        });
        const data = await res.json().catch(() => ({}));
        if (res.status >= 400 && res.status < 500) {
          clearInterval(interval);
          addLog(`Render status check failed: ${data.error || res.status}`, 'error');
          setAppState(isInitial ? 'IDLE' : 'VIDEO_READY');
          return;
        }

        if (data.state === 'ACTIVE') {
          clearInterval(interval);
          const vidRes = await fetch(`/api/video/${encodeURIComponent(fileId)}`, {
            headers: { 'x-client-id': getClientId() },
          });
          if (!vidRes.ok) {
            addLog(`Failed to download rendered video (HTTP ${vidRes.status}).`, 'error');
            setAppState(isInitial ? 'IDLE' : 'VIDEO_READY');
            return;
          }
          const vidBlob = await vidRes.blob();
          const blobUrl = URL.createObjectURL(vidBlob);
          addLog('Render complete. Reel ready.', 'success');
          addVersion(interactionId, blobUrl, promptText);
          setAppState('VIDEO_READY');
        } else if (data.state === 'FAILED') {
          clearInterval(interval);
          addLog('Video generation reported a failure.', 'error');
          setAppState(isInitial ? 'IDLE' : 'VIDEO_READY');
        } else if (data.state !== lastState) {
          lastState = data.state;
          addLog(`Render status: ${data.state}`);
        }
      } catch (e: any) {
        addLog(`Polling error: ${e.message}`, 'error');
      }
    }, 5000);
  };

  const handleSubmit = async () => {
    if (!selectedSku || !selectedCampaign || isGenerating) return;

    versionCount.current = 0;
    setVersions([]);
    setSelectedLabel(null);
    setEditOpen(false);
    setPromptOpen(false);
    setLogs([]);

    try {
      setAppState('GENERATING_PROMPT');
      addLog(`SKU: ${selectedSku.sku} · ${selectedSku.name}`, 'info');
      addLog(`Campaign: ${selectedCampaign.name}`, 'info');
      addLog('Preparing reference photos…', 'warn');

      const [productImages, atmosphereImages] = await Promise.all([
        toInlineImages([selectedSku.imageUrl]),
        toInlineImages([selectedCampaign.imageUrl]),
      ]);

      setSubmittedImages([selectedSku.imageUrl, selectedCampaign.imageUrl]);

      const extraNote = creativeNote.trim();
      const atmosphereDesc = [
        selectedCampaign.description.replace(/\{product_id\}/g, selectedSku.name),
        selectedPacing.directive,
        extraNote ? `Extra direction: ${extraNote}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      addLog('Writing social reel directive…', 'warn');
      const promptRes = await fetch('/api/generate-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-client-id': getClientId() },
        body: JSON.stringify({
          productDesc: `${selectedSku.name} (${selectedSku.sku}): ${selectedSku.description}`,
          atmosphereDesc,
          productImages,
          atmosphereImages,
        }),
      });
      const promptData = await promptRes.json();
      if (!promptRes.ok) throw new Error(promptData.error || 'Failed to generate prompt');

      const generatedPrompt = promptData.prompt as string;
      addLog('Shot list ready.', 'success');

      setAppState('GENERATING_VIDEO');
      addLog('Starting Omni video render…', 'warn');

      const videoRes = await fetch('/api/generate-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-client-id': getClientId() },
        body: JSON.stringify({ prompt: generatedPrompt, productImages, atmosphereImages }),
      });
      const videoData = await videoRes.json();
      if (!videoRes.ok) throw new Error(videoData.error || 'Failed to start video generation');

      addLog('Render job submitted.', 'success');
      pollVideoStatus(videoData.fileId, videoData.interactionId, generatedPrompt, true);
    } catch (e: any) {
      setAppState('IDLE');
      addLog(`Error: ${e.message}`, 'error');
    }
  };

  const handleEdit = async () => {
    if (!selected || !editText.trim() || isGenerating) return;
    const instructions = editText.trim();
    const fromLabel = selected.label;
    const fromInteractionId = selected.interactionId;

    setEditOpen(false);
    setEditText('');
    setAppState('GENERATING_VIDEO');
    addLog(`Editing ${fromLabel}: ${instructions}`, 'warn');

    try {
      const res = await fetch('/api/edit-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-client-id': getClientId() },
        body: JSON.stringify({ previousInteractionId: fromInteractionId, instructions }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Edit failed');

      addLog('Edit job submitted.', 'success');
      pollVideoStatus(data.fileId, data.interactionId, instructions, false);
    } catch (e: any) {
      setAppState('VIDEO_READY');
      addLog(`Edit failed: ${e.message}`, 'error');
    }
  };

  const selectVersion = (label: string) => {
    setSelectedLabel(label);
    setEditOpen(false);
  };

  const downloadVideo = async (version: VideoVersion) => {
    setDownloading(true);
    try {
      const res = version.videoUrl.startsWith('blob:')
        ? await fetch(version.videoUrl)
        : await fetch(version.videoUrl, { headers: { 'x-client-id': getClientId() } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = selectedSku ? selectedSku.sku.toLowerCase().replace(/[^a-z0-9-]+/g, '-') : 'reel';
      a.download = `${slug}-${version.label.toLowerCase()}.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      addLog(`Download failed: ${e.message}`, 'error');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="md:h-screen w-full flex flex-col md:overflow-hidden bg-zinc-950 font-sans text-zinc-50">
      <div className="flex-1 flex flex-col md:flex-row md:overflow-hidden">
        {/* LEFT — STORE SKU & CAMPAIGN STUDIO */}
        <aside className="w-full md:w-[540px] md:shrink-0 md:overflow-y-auto p-6 md:p-8 border-b md:border-b-0 md:border-r border-zinc-800/80 flex flex-col gap-6">
          <header className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Omni Product Studio
            </h1>
            <p className="text-xs leading-relaxed text-zinc-400">
              Pair your store SKU photos with three signature campaign aesthetics for quick social
              video reels.
            </p>
          </header>

          <SkuCatalogGrid
            skus={skus}
            selectedId={selectedSku?.id ?? null}
            onSelect={(sku) => setSelectedSkuId(sku.id)}
            onEdit={(sku) => setEditorMode({ kind: 'sku', item: sku })}
            onAdd={() => setEditorMode({ kind: 'sku', item: null })}
            disabled={isGenerating}
          />

          <CampaignAestheticsGrid
            campaigns={campaigns}
            selectedId={selectedCampaign?.id ?? null}
            onSelect={(campaign) => setSelectedCampaignId(campaign.id)}
            onEdit={(campaign) => setEditorMode({ kind: 'campaign', item: campaign })}
            disabled={isGenerating}
          />

          <section className="space-y-3 pt-1 border-t border-zinc-800/70">
            <div className="space-y-1.5 pt-3">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-medium text-zinc-300">Editing Rhythm</span>
                <span className="text-[11px] text-zinc-500">{selectedPacing.note}</span>
              </div>
              <div
                className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-zinc-900 border border-zinc-800/80"
                role="group"
                aria-label="Editing rhythm"
              >
                {REEL_PACING_PRESETS.map((preset) => {
                  const active = preset.id === pacingId;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setPacingId(preset.id)}
                      disabled={isGenerating}
                      className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap truncate disabled:opacity-50 ${
                        active
                          ? 'bg-zinc-100 text-zinc-950'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="creative-note" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Quick direction note <span className="text-zinc-500 font-normal">(optional)</span>
              </label>
              <input
                id="creative-note"
                type="text"
                value={creativeNote}
                onChange={(e) => setCreativeNote(e.target.value)}
                disabled={isGenerating}
                placeholder="e.g. Emphasize glass sheen and hold final frame for ad copy"
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-400 disabled:opacity-50"
              />
            </div>
          </section>

          {storageNotice && (
            <p className="text-[11px] text-amber-300 bg-amber-950/30 border border-amber-800/50 rounded-lg px-3 py-2">
              {storageNotice}
            </p>
          )}

          <div className="space-y-2.5 mt-auto pt-1">
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!canSubmit}
              className="group inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-semibold text-zinc-950 bg-zinc-100 hover:bg-white rounded-lg transition-colors w-full disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Generating reel…
                </>
              ) : (
                <>
                  Create Social Reel
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                </>
              )}
            </button>

            <div className="flex items-center justify-between text-[11px] text-zinc-400 gap-3">
              <span className="truncate font-mono tabular-nums">
                {selectedSku ? selectedSku.sku : 'No SKU'} ·{' '}
                {selectedCampaign ? selectedCampaign.name : 'No campaign'} · {selectedPacing.label}
              </span>
              {hasCustomCatalog && !isGenerating && (
                <button
                  type="button"
                  onClick={handleResetCatalog}
                  className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-200 transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset defaults
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* RIGHT — OUTPUT STAGE */}
        <main className="w-full md:flex-1 p-6 md:p-10 min-h-[50vh] md:min-h-0 md:overflow-y-auto flex flex-col justify-center">
          <div className="w-full max-w-4xl mx-auto">
            {otherVersions.length > 0 && (
              <div className="flex gap-3 md:gap-4 mb-6">
                <div className="flex-none w-12" />
                <ScrollRow className="flex-1 min-w-0" rowClassName="gap-4" deps={[otherVersions.length]}>
                  {otherVersions.map((v) => (
                    <button
                      key={v.label}
                      type="button"
                      onClick={() => selectVersion(v.label)}
                      className="group flex-none text-left"
                    >
                      <div className="font-mono text-xs text-zinc-400 group-hover:text-white mb-1.5 transition-colors">
                        {v.label}
                      </div>
                      <video
                        src={v.videoUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-40 aspect-video rounded-md object-cover bg-black opacity-75 group-hover:opacity-100 transition-opacity"
                      />
                    </button>
                  ))}
                </ScrollRow>
              </div>
            )}

            <div className="flex gap-3 md:gap-4">
              <div className="flex-none w-12 pt-1">
                {appState === 'VIDEO_READY' && selected && (
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => setEditOpen((o) => !o)}
                      className="font-mono text-sm font-medium text-white text-left hover:text-zinc-300 transition-colors"
                    >
                      {selected.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditOpen((o) => !o)}
                      className={`text-xs font-medium text-left transition-colors ${
                        editOpen ? 'text-white' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadVideo(selected)}
                      disabled={downloading}
                      aria-label={`Download ${selected.label}`}
                      title="Download video"
                      className="w-fit text-zinc-400 hover:text-white transition-colors disabled:opacity-50"
                    >
                      {downloading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <VideoOutput
                  appState={appState}
                  videoUrl={selected?.videoUrl ?? null}
                  logs={logs}
                  selectedSku={selectedSku}
                  selectedCampaign={selectedCampaign}
                  pacingLabel={selectedPacing.label}
                />
              </div>
            </div>

            {appState === 'IDLE' && selectedSku && selectedCampaign && (
              <div className="flex gap-3 md:gap-4 mt-4">
                <div className="flex-none w-12" />
                <div className="flex-1 min-w-0 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                  <span>
                    Click any card on the left to swap your SKU photo or campaign aesthetic.
                  </span>
                  <span className="text-zinc-500">Ready to render</span>
                </div>
              </div>
            )}

            <AnimatePresence initial={false}>
              {editOpen && appState === 'VIDEO_READY' && selected && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden"
                >
                  <div className="flex gap-3 md:gap-4 mt-4">
                    <div className="flex-none w-12" />
                    <div className="flex-1 min-w-0">
                      <textarea
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        placeholder={`Describe changes to ${selected.label} — e.g. "warmer rim light", "slower push-in"…`}
                        className="w-full rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-200 p-3.5 text-sm leading-relaxed focus:outline-none focus:ring-1 focus:ring-zinc-400 resize-y min-h-[96px]"
                      />
                      <button
                        type="button"
                        onClick={handleEdit}
                        disabled={!editText.trim()}
                        className="group mt-3 inline-flex items-center justify-center gap-2 px-6 py-2.5 text-xs font-semibold text-zinc-950 bg-zinc-100 hover:bg-white rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Apply Edit
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {appState === 'VIDEO_READY' && submittedImages.length > 0 && (
              <div className="flex gap-3 md:gap-4 mt-6">
                <div className="flex-none w-12" />
                <ScrollRow className="flex-1 min-w-0" rowClassName="gap-2.5" deps={[submittedImages.length]}>
                  {submittedImages.map((src, i) => (
                    <img
                      key={i}
                      src={src}
                      alt={i === 0 ? 'SKU reference' : 'Campaign reference'}
                      referrerPolicy="no-referrer"
                      className="flex-none w-24 h-16 rounded-md object-cover bg-zinc-900 border border-zinc-800/80"
                    />
                  ))}
                </ScrollRow>
              </div>
            )}

            {appState === 'VIDEO_READY' && selected?.prompt && (
              <div className="flex gap-3 md:gap-4 mt-5">
                <div className="flex-none w-12" />
                <div className="flex-1 min-w-0">
                  <button
                    type="button"
                    onClick={() => setPromptOpen((o) => !o)}
                    className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 hover:text-white transition-colors"
                  >
                    <ChevronRight
                      className={`w-4 h-4 transition-transform ${promptOpen ? 'rotate-90' : ''}`}
                    />
                    Director Prompt
                  </button>
                  <AnimatePresence initial={false}>
                    {promptOpen && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <p className="mt-3 rounded-lg bg-zinc-900 border border-zinc-800 p-4 font-mono text-xs leading-relaxed text-zinc-300 whitespace-pre-wrap">
                          {selected.prompt}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      {/* FOOTER — usage disclaimer */}
      <footer className="shrink-0 border-t border-zinc-800/60 bg-zinc-950 px-6 md:px-10 py-3">
        <div className="max-w-5xl space-y-1 text-xs leading-relaxed text-zinc-500">
          <p>
            By using this feature, you confirm that you have the necessary rights to any content that
            you upload. Do not generate content that infringes on others’ intellectual property or
            privacy rights. Your use of this generative AI service is subject to our{' '}
            <a
              href="https://policies.google.com/terms/generative-ai/use-policy"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-zinc-400 transition-colors"
            >
              Prohibited Use Policy
            </a>
            .
          </p>
          <p>
            Please note that uploads, including those from Google Workspace, may be used to develop
            and improve Google products and services in accordance with our{' '}
            <a
              href="https://ai.google.dev/gemini-api/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-zinc-400 transition-colors"
            >
              terms
            </a>
            .
          </p>
        </div>
      </footer>

      <AssetEditorModal
        mode={editorMode}
        canDeleteSku={skus.length > 1}
        onClose={() => setEditorMode(null)}
        onSaveSku={handleSaveSku}
        onDeleteSku={handleDeleteSku}
        onSaveCampaign={handleSaveCampaign}
      />
    </div>
  );
}