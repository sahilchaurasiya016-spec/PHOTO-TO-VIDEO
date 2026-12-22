import React, { useState } from 'react';
import { Check, Pencil, Plus, Package, Layers } from 'lucide-react';
import { SkuItem, CampaignAesthetic } from '../data.js';

interface FallbackImageProps {
  src: string;
  alt: string;
  kind: 'sku' | 'campaign';
  label: string;
  className?: string;
}

function ResilientImage({ src, alt, kind, label, className = '' }: FallbackImageProps) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-zinc-900 text-zinc-500 ${className}`}
      >
        {kind === 'sku' ? <Package className="w-5 h-5" /> : <Layers className="w-5 h-5" />}
        <span className="text-[11px] px-2 text-center line-clamp-1">{label}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

interface SkuGridProps {
  skus: SkuItem[];
  selectedId: string | null;
  onSelect: (sku: SkuItem) => void;
  onEdit: (sku: SkuItem) => void;
  onAdd: () => void;
  disabled?: boolean;
}

export function SkuCatalogGrid({
  skus,
  selectedId,
  onSelect,
  onEdit,
  onAdd,
  disabled = false,
}: SkuGridProps) {
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Store SKUs</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Select a SKU photo or upload your own product shot.
          </p>
        </div>
        <button
          type="button"
          onClick={onAdd}
          disabled={disabled}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300 hover:text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed py-1 px-2 rounded-md hover:bg-zinc-900"
        >
          <Plus className="w-3.5 h-3.5" />
          Add SKU
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        {skus.map((item) => {
          const isSelected = item.id === selectedId;
          return (
            <div key={item.id} className="group relative flex flex-col">
              <button
                type="button"
                onClick={() => onSelect(item)}
                disabled={disabled}
                aria-pressed={isSelected}
                className={`text-left rounded-lg overflow-hidden transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-100 disabled:opacity-50 disabled:cursor-not-allowed ${
                  isSelected
                    ? 'ring-2 ring-zinc-100 bg-zinc-900'
                    : 'ring-1 ring-zinc-800/90 hover:ring-zinc-600 bg-zinc-900/50'
                }`}
              >
                <div className="relative aspect-[4/3] w-full bg-zinc-200 overflow-hidden">
                  <ResilientImage
                    src={item.imageUrl}
                    alt={`${item.name} (${item.sku})`}
                    kind="sku"
                    label={item.name}
                    className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 left-1.5 w-5 h-5 rounded-full bg-zinc-950/90 text-zinc-50 flex items-center justify-center ring-1 ring-zinc-100/80"
                    >
                      <Check className="w-3 h-3" strokeWidth={2.5} />
                    </span>
                  )}
                </div>
                <div className="px-2 py-2 space-y-0.5">
                  <div className="text-[10px] font-mono tabular-nums text-zinc-400 truncate">
                    {item.sku} · {item.category}
                  </div>
                  <div className="text-xs font-medium text-zinc-100 truncate">{item.name}</div>
                </div>
              </button>

              {!disabled && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit(item);
                  }}
                  aria-label={`Edit ${item.name}`}
                  title={`Edit ${item.name}`}
                  className="absolute top-1.5 right-1.5 p-1.5 rounded-md bg-zinc-950/75 text-zinc-200 hover:bg-zinc-950 hover:text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

interface CampaignGridProps {
  campaigns: CampaignAesthetic[];
  selectedId: string | null;
  onSelect: (campaign: CampaignAesthetic) => void;
  onEdit: (campaign: CampaignAesthetic) => void;
  disabled?: boolean;
}

export function CampaignAestheticsGrid({
  campaigns,
  selectedId,
  onSelect,
  onEdit,
  disabled = false,
}: CampaignGridProps) {
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Signature Campaigns</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Three curated campaign aesthetics ready for one-click reels.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        {campaigns.map((camp) => {
          const isSelected = camp.id === selectedId;
          return (
            <div key={camp.id} className="group relative flex flex-col">
              <button
                type="button"
                onClick={() => onSelect(camp)}
                disabled={disabled}
                aria-pressed={isSelected}
                className={`text-left rounded-lg overflow-hidden transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-100 disabled:opacity-50 disabled:cursor-not-allowed ${
                  isSelected
                    ? 'ring-2 ring-zinc-100 bg-zinc-900'
                    : 'ring-1 ring-zinc-800/90 hover:ring-zinc-600 bg-zinc-900/50'
                }`}
              >
                <div className="relative aspect-[4/3] w-full bg-zinc-900 overflow-hidden">
                  <ResilientImage
                    src={camp.imageUrl}
                    alt={`${camp.name} campaign aesthetic`}
                    kind="campaign"
                    label={camp.name}
                    className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 left-1.5 w-5 h-5 rounded-full bg-zinc-950/90 text-zinc-50 flex items-center justify-center ring-1 ring-zinc-100/80"
                    >
                      <Check className="w-3 h-3" strokeWidth={2.5} />
                    </span>
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-2">
                    <div className="text-xs font-semibold text-white leading-tight truncate">
                      {camp.name}
                    </div>
                  </div>
                </div>
                <div className="px-2 py-1.5">
                  <div className="text-[11px] text-zinc-400 truncate">{camp.lighting}</div>
                </div>
              </button>

              {!disabled && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit(camp);
                  }}
                  aria-label={`Customize ${camp.name}`}
                  title={`Customize ${camp.name}`}
                  className="absolute top-1.5 right-1.5 p-1.5 rounded-md bg-zinc-950/75 text-zinc-200 hover:bg-zinc-950 hover:text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
