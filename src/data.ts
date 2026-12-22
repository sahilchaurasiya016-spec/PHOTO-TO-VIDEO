import skuBotanicalSerumImg from './assets/images/sku_botanical_serum_1797939943546.jpg';
import skuCeramicVesselImg from './assets/images/sku_ceramic_vessel_1797939943989.jpg';
import skuLinenMistImg from './assets/images/sku_linen_mist_1797939943344.jpg';
import campaignSunlitAtelierImg from './assets/images/campaign_sunlit_atelier_1797939943091.jpg';
import campaignVelvetDuskImg from './assets/images/campaign_velvet_dusk_1797939944859.jpg';
import campaignCoastalMineralImg from './assets/images/campaign_coastal_mineral_1797939947284.jpg';

export interface SkuItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  imageUrl: string;
  description: string;
  prompt: string;
}

export interface CampaignAesthetic {
  id: string;
  name: string;
  lighting: string;
  imageUrl: string;
  description: string;
  prompt: string;
}

export interface ReelPacingPreset {
  id: 'signature' | 'social_hook' | 'macro_hold';
  label: string;
  note: string;
  directive: string;
}

export const DEFAULT_SKUS: SkuItem[] = [
  {
    id: 'sku-014',
    sku: 'SKU-014',
    name: 'Botanical Serum',
    category: 'Skincare',
    imageUrl: skuBotanicalSerumImg,
    description:
      'A 30ml amber apothecary glass dropper serum bottle with a matte black pipette cap and minimalist textured cream paper label.',
    prompt:
      'Clean studio packshot of a single 30ml amber glass dropper serum bottle with a matte black pipette cap and blank textured cream label on a seamless soft neutral background.',
  },
  {
    id: 'sku-027',
    sku: 'SKU-027',
    name: 'Stoneware Diffuser',
    category: 'Home',
    imageUrl: skuCeramicVesselImg,
    description:
      'A sculptural matte sand-oat speckled stoneware reed diffuser vessel featuring a brushed brass collar ring and slender dark diffuser reeds.',
    prompt:
      'Clean studio packshot of a single matte speckled stoneware reed diffuser vessel with a brushed brass collar and slender dark wood reeds on a seamless soft neutral background.',
  },
  {
    id: 'sku-031',
    sku: 'SKU-031',
    name: 'Linen Room Mist',
    category: 'Fragrance',
    imageUrl: skuLinenMistImg,
    description:
      'A smoked charcoal glass room and linen spray bottle with a matte black fine-mist atomizer cap and woven off-white paper band.',
    prompt:
      'Clean studio packshot of a single smoked charcoal glass spray bottle with a matte black atomizer cap and woven cream paper label on a seamless soft neutral background.',
  },
];

export const DEFAULT_CAMPAIGNS: CampaignAesthetic[] = [
  {
    id: 'sunlit-atelier',
    name: 'Sunlit Atelier',
    lighting: 'Warm morning · Limestone',
    imageUrl: campaignSunlitAtelierImg,
    description:
      'Sunlit Atelier campaign aesthetic. Raw honed pale limestone ground meeting a textured warm limewash plaster wall. Crisp directional morning sunlight casts delicate botanical leaf shadows across the stone, keeping {product_id} crisp, calm, and tactile with airy warm neutrals.',
    prompt:
      'Raw honed pale limestone ground meeting a warm textured limewash plaster wall, crisp morning sunlight casting delicate botanical leaf shadows, minimalist editorial set, no products.',
  },
  {
    id: 'velvet-dusk',
    name: 'Velvet Dusk',
    lighting: 'Low amber · Dark basalt',
    imageUrl: campaignVelvetDuskImg,
    description:
      'Velvet Dusk campaign aesthetic. Dark honed basalt stone ledge against deep smoked walnut wood. Low golden-amber rim light rakes across the matte stone grain and highlights reflections on {product_id}, delivering moody, high-contrast evening elegance.',
    prompt:
      'Dark honed basalt stone ledge against deep smoked walnut wood, warm low golden-amber directional rim light raking across matte stone grain, moody luxury set, no products.',
  },
  {
    id: 'coastal-mineral',
    name: 'Coastal Mineral',
    lighting: 'Soft daylight · Travertine',
    imageUrl: campaignCoastalMineralImg,
    description:
      'Coastal Mineral campaign aesthetic. Pale porous travertine stone meeting shallow crystal-clear still water. Soft coastal daylight casts delicate shimmering caustic light reflections beside {product_id}, evoking fresh mineral purity and serene luxury.',
    prompt:
      'Pale porous travertine stone meeting shallow crystal-clear still water edge, soft diffused coastal daylight creating shimmering caustic reflections, airy serene set, no products.',
  },
];

export const REEL_PACING_PRESETS: ReelPacingPreset[] = [
  {
    id: 'signature',
    label: 'Signature Cut',
    note: 'Balanced 4-shot luxury edit',
    directive:
      'Editing rhythm: balanced 4-shot editorial arc — establishing hero, tactile macro detail, smooth subtle arc, and a calm held hero ending.',
  },
  {
    id: 'social_hook',
    label: 'Quick Social Hook',
    note: 'Fast opening cut for Reels & TikTok',
    directive:
      'Editing rhythm: social-first short-form pacing — open with a punchy crisp 1.0s close-up hook on the product silhouette, brisk clean cuts showing texture and rim light, ending on a crisp legible hero lockup frame.',
  },
  {
    id: 'macro_hold',
    label: 'Texture Study',
    note: 'Slow macro pans & calm hold',
    directive:
      'Editing rhythm: restrained 3-shot macro study — ultra-slow push-in on glass/ceramic surface texture, soft light shift across the edge, and an extended serene hero hold.',
  },
];

const SKUS_STORAGE_KEY = 'omni_store_skus_v1';
const CAMPAIGNS_STORAGE_KEY = 'omni_store_campaigns_v1';

export function loadStoredSkus(): SkuItem[] {
  try {
    const raw = window.localStorage.getItem(SKUS_STORAGE_KEY);
    if (!raw) return DEFAULT_SKUS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_SKUS;
    return parsed.filter(
      (item: any): item is SkuItem =>
        item &&
        typeof item.id === 'string' &&
        typeof item.sku === 'string' &&
        typeof item.name === 'string' &&
        typeof item.imageUrl === 'string' &&
        typeof item.description === 'string'
    );
  } catch {
    return DEFAULT_SKUS;
  }
}

export function saveStoredSkus(skus: SkuItem[]): boolean {
  try {
    window.localStorage.setItem(SKUS_STORAGE_KEY, JSON.stringify(skus));
    return true;
  } catch {
    return false;
  }
}

export function loadStoredCampaigns(): CampaignAesthetic[] {
  try {
    const raw = window.localStorage.getItem(CAMPAIGNS_STORAGE_KEY);
    if (!raw) return DEFAULT_CAMPAIGNS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length !== 3) return DEFAULT_CAMPAIGNS;
    return parsed.filter(
      (item: any): item is CampaignAesthetic =>
        item &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.imageUrl === 'string' &&
        typeof item.description === 'string'
    );
  } catch {
    return DEFAULT_CAMPAIGNS;
  }
}

export function saveStoredCampaigns(campaigns: CampaignAesthetic[]): boolean {
  try {
    window.localStorage.setItem(CAMPAIGNS_STORAGE_KEY, JSON.stringify(campaigns));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredCatalog(): void {
  try {
    window.localStorage.removeItem(SKUS_STORAGE_KEY);
    window.localStorage.removeItem(CAMPAIGNS_STORAGE_KEY);
  } catch {
    // ignore storage access issues
  }
}

let fallbackClientId = '';
const VALID_CLIENT_ID_RE = /^[a-zA-Z0-9._-]{8,128}$/;

function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + '_' + Date.now().toString(36) + '_cid';
}

export function getClientId(): string {
  try {
    const storage = window.sessionStorage;
    const existing = storage.getItem('__aistudio_client_id');
    if (existing && VALID_CLIENT_ID_RE.test(existing)) return existing;
    const created = createClientId();
    storage.setItem('__aistudio_client_id', created);
    return created;
  } catch {
    if (!fallbackClientId || !VALID_CLIENT_ID_RE.test(fallbackClientId)) {
      fallbackClientId = createClientId();
    }
    return fallbackClientId;
  }
}
