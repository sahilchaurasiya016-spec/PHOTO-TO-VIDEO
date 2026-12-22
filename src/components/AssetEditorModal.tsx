import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Trash2, Upload, X } from 'lucide-react';
import { CampaignAesthetic, SkuItem, getClientId } from '../data.js';
import { downscaleToDataUrl } from '../images.js';

export type EditorMode =
  | { kind: 'sku'; item: SkuItem | null }
  | { kind: 'campaign'; item: CampaignAesthetic };

interface AssetEditorModalProps {
  mode: EditorMode | null;
  canDeleteSku: boolean;
  onClose: () => void;
  onSaveSku: (sku: SkuItem) => void;
  onDeleteSku: (id: string) => void;
  onSaveCampaign: (campaign: CampaignAesthetic) => void;
}

export function AssetEditorModal({
  mode,
  canDeleteSku,
  onClose,
  onSaveSku,
  onDeleteSku,
  onSaveCampaign,
}: AssetEditorModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [skuCode, setSkuCode] = useState('');
  const [category, setCategory] = useState('');
  const [lighting, setLighting] = useState('');
  const [description, setDescription] = useState('');
  const [prompt, setPrompt] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [dragging, setDragging] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!mode) return;
    setError(null);
    if (mode.kind === 'sku') {
      const existing = mode.item;
      setName(existing?.name ?? '');
      setSkuCode(existing?.sku ?? '');
      setCategory(existing?.category ?? 'Featured');
      setDescription(existing?.description ?? '');
      setPrompt(existing?.prompt ?? '');
      setImageUrl(existing?.imageUrl ?? '');
      setLighting('');
    } else {
      const existing = mode.item;
      setName(existing.name);
      setLighting(existing.lighting);
      setDescription(existing.description);
      setPrompt(existing.prompt);
      setImageUrl(existing.imageUrl);
      setSkuCode('');
      setCategory('');
    }
  }, [mode]);

  useEffect(() => {
    if (!mode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !generating) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, generating, onClose]);

  if (!mode) return null;

  const isSku = mode.kind === 'sku';
  const isNewSku = isSku && !mode.item;

  const processFile = async (fileList: FileList | null) => {
    const file = Array.from(fileList ?? []).find((f) => f.type.startsWith('image/'));
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    try {
      // Keep stored library photos crisp yet compact for localStorage persistence
      const compactUrl = await downscaleToDataUrl(objectUrl, 960, 0.8);
      setImageUrl(compactUrl);
      setError(null);
    } catch {
      setError('Could not process that image file.');
    } finally {
      URL.revokeObjectURL(objectUrl);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleGenerateImage = async () => {
    const brief = prompt.trim() || description.trim() || name.trim();
    if (!brief) {
      setError('Enter a name or visual direction first.');
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-client-id': getClientId() },
        body: JSON.stringify({ prompt: brief, type: isSku ? 'product' : 'atmosphere' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Image generation failed');
      if (!data.imageUrl) throw new Error('No image returned from server.');
      // Downscale before storing in localStorage
      const compactUrl = await downscaleToDataUrl(data.imageUrl, 960, 0.8);
      setImageUrl(compactUrl);
    } catch (err: any) {
      setError(err.message || 'Failed to generate image.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a name.');
      return;
    }
    if (!imageUrl) {
      setError('Please upload or generate a photo.');
      return;
    }

    if (isSku) {
      const cleanSku = skuCode.trim() || `SKU-${Math.floor(100 + Math.random() * 900)}`;
      const cleanName = name.trim();
      onSaveSku({
        id: mode.item?.id ?? `sku-${Date.now()}`,
        sku: cleanSku,
        name: cleanName,
        category: category.trim() || 'Store',
        imageUrl,
        description:
          description.trim() || `${cleanName} (${cleanSku}), accurate to the uploaded studio photo.`,
        prompt: prompt.trim() || description.trim() || cleanName,
      });
    } else {
      const cleanName = name.trim();
      onSaveCampaign({
        id: mode.item.id,
        name: cleanName,
        lighting: lighting.trim() || 'Custom lighting',
        imageUrl,
        description:
          description.trim() ||
          `${cleanName} campaign aesthetic framing {product_id} with crisp editorial lighting and clean surface contrast.`,
        prompt: prompt.trim() || description.trim() || cleanName,
      });
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={() => {
        if (!generating) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-editor-title"
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl bg-zinc-950 border border-zinc-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
          <h3 id="asset-editor-title" className="text-sm font-semibold text-zinc-100">
            {isSku
              ? isNewSku
                ? 'Add Store SKU'
                : `Edit ${mode.item?.name}`
              : `Customize ${mode.item.name}`}
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={generating}
            aria-label="Close editor"
            className="p-1 text-zinc-400 hover:text-white rounded-md hover:bg-zinc-900 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Photo upload / preview */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-zinc-300">
              {isSku ? 'SKU Photo' : 'Campaign Reference Frame'}
            </label>
            <div
              onClick={() => !generating && fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                if (!generating) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (!generating) processFile(e.dataTransfer.files);
              }}
              className={`relative aspect-[16/9] rounded-lg overflow-hidden border border-dashed cursor-pointer transition-colors flex items-center justify-center ${
                dragging
                  ? 'border-zinc-200 bg-zinc-900'
                  : 'border-zinc-700 hover:border-zinc-500 bg-zinc-900/60'
              }`}
            >
              {imageUrl ? (
                <>
                  <img
                    src={imageUrl}
                    alt={name || 'Preview'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-black/45 opacity-0 hover:opacity-100 transition-opacity flex items-center justify-center gap-2 text-xs font-medium text-white">
                    <Upload className="w-4 h-4" />
                    Replace photo
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-1.5 text-zinc-400 px-4 text-center">
                  <Upload className="w-5 h-5" />
                  <span className="text-xs font-medium">Drop image or click to upload</span>
                  <span className="text-[11px] text-zinc-500">JPG, PNG, or WebP</span>
                </div>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => processFile(e.target.files)}
            />
          </div>

          {isSku ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-zinc-300 mb-1">Product Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Botanical Serum"
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">SKU Code</label>
                <input
                  type="text"
                  value={skuCode}
                  onChange={(e) => setSkuCode(e.target.value)}
                  placeholder="SKU-042"
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-3 py-2 text-sm font-mono text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-400"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">Campaign Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Sunlit Atelier"
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Lighting & Material Cue
                </label>
                <input
                  type="text"
                  value={lighting}
                  onChange={(e) => setLighting(e.target.value)}
                  placeholder="Warm morning · Limestone"
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-400"
                />
              </div>
            </div>
          )}

          {isSku && (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">Category</label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Skincare, Home, Apparel…"
                className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-400"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">
              {isSku ? 'Product Details for Video Lock' : 'Campaign Art Direction'}
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder={
                isSku
                  ? 'Describe material, finish, cap/label color so the reel stays faithful to your SKU.'
                  : 'Describe surface textures, lighting direction, and mood. Use {product_id} to reference the selected SKU.'
              }
              className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs leading-relaxed text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-400 resize-y"
            />
          </div>

          <div className="rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-3 space-y-2">
            <label className="block text-xs font-medium text-zinc-300">
              Optional: Generate a fresh photo instead of uploading
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  isSku
                    ? 'Studio packshot prompt for this SKU…'
                    : 'Backdrop textures and lighting prompt…'
                }
                className="flex-1 min-w-0 rounded-md bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-zinc-400"
              />
              <button
                type="button"
                onClick={handleGenerateImage}
                disabled={generating}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {generating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Generating
                  </>
                ) : (
                  'Generate'
                )}
              </button>
            </div>
          </div>

          {error && (
            <p className="text-xs text-red-300 bg-red-950/40 border border-red-900/60 px-3 py-2 rounded-lg">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-zinc-800">
            <div>
              {isSku && mode.item && canDeleteSku && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteSku(mode.item!.id);
                    onClose();
                  }}
                  disabled={generating}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-red-400 hover:text-red-300 py-2 px-2 rounded-md hover:bg-red-950/30 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete SKU
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={generating}
                className="px-4 py-2 text-xs font-medium text-zinc-300 hover:text-white rounded-lg hover:bg-zinc-900 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={generating}
                className="px-4 py-2 text-xs font-semibold bg-zinc-100 text-zinc-950 hover:bg-white rounded-lg transition-colors disabled:opacity-50"
              >
                {isSku ? (isNewSku ? 'Add SKU' : 'Save SKU') : 'Save Campaign'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
