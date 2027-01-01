import OBR, { buildLabel } from "@owlbear-rodeo/sdk";
import type { Image, Item, Label } from "@owlbear-rodeo/sdk";
import {
  CONDITIONS_KEY,
  CONDITION_BADGE_KEY,
  CUSTOM_CONDITIONS_KEY,
  STANDARD_CONDITION_COLORS_KEY,
  STANDARD_CONDITION_ICONS_KEY,
  type PlayerCondition
} from "./constants";
import { normalizeCondition } from "./condition-defaults";
import {
  computeConditionBadgeLayout,
  isConditionDisplayEnabled,
  visibleConditionMarkers
} from "./condition-badge-layout";
import { imageTokenUnrotatedCenter } from "./stat-badge-geometry";
import { needsUpdate, toPlainData } from "./overlay-item-comparison";

const PREFIX = "duck-and-dungeon-condition-local-";

let cachedLocalItems: Item[] | null = null;
let offLocalItemsChange: (() => void) | undefined;
let cachedSceneDpi: number | undefined;
let offGridChange: (() => void) | undefined;
let cachedSceneMetadata: Record<string, unknown> | null = null;
let offMetadataChange: (() => void) | undefined;
let cleanedLegacyIds = new Set<string>();

async function getCachedSceneMetadata(): Promise<Record<string, unknown>> {
  if (cachedSceneMetadata === null) {
    cachedSceneMetadata = toPlainData(await OBR.scene.getMetadata());
    offMetadataChange = OBR.scene.onMetadataChange(metadata => {
      cachedSceneMetadata = toPlainData(metadata);
    });
  }
  return cachedSceneMetadata;
}

async function getCachedLocalItems(): Promise<Item[]> {
  if (cachedLocalItems === null) {
    cachedLocalItems = toPlainData(await OBR.scene.local.getItems());
    offLocalItemsChange = OBR.scene.local.onChange(items => {
      cachedLocalItems = toPlainData(items);
    });
  }
  return cachedLocalItems;
}

async function getCachedSceneDpi(): Promise<number> {
  if (cachedSceneDpi === undefined) {
    cachedSceneDpi = await OBR.scene.grid.getDpi();
    offGridChange = OBR.scene.grid.onChange(grid => {
      cachedSceneDpi = grid.dpi;
    });
  }
  return cachedSceneDpi;
}

export function resetConditionBadgeCache(): void {
  offLocalItemsChange?.();
  offGridChange?.();
  offMetadataChange?.();
  offLocalItemsChange = undefined;
  offGridChange = undefined;
  offMetadataChange = undefined;
  cachedLocalItems = null;
  cachedSceneDpi = undefined;
  cachedSceneMetadata = null;
  cleanedLegacyIds.clear();
}

function markerId(tokenId: string, conditionId: string): string {
  return `${PREFIX}${tokenId}-${conditionId}`;
}

function makeConditionLabel(
  id: string,
  name: string,
  center: { x: number; y: number },
  width: number,
  height: number,
  symbol: string,
  color: string,
  isEmoji: boolean,
  zIndex: number
): Label {
  const fontSize = isEmoji
    ? height * 0.84
    : Math.min(height * 0.72, width / Math.max(1, symbol.length * 0.62 + 0.25));

  // Owlbear Label items anchor at bottom-center; offset by height / 2 to center at `center.y`.
  return buildLabel()
    .id(id)
    .name(`${name} Condition Marker`)
    .position({ x: center.x, y: center.y + height / 2 })
    .rotation(0)
    .scale({ x: 1, y: 1 })
    .layer("POINTER")
    .zIndex(zIndex)
    .locked(true)
    .visible(true)
    .disableHit(true)
    .disableAutoZIndex(true)
    .plainText(symbol)
    .width(width)
    .height(height)
    .padding(0)
    .fontFamily(isEmoji ? "Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, Roboto" : "Roboto")
    .fontSize(fontSize)
    .fontWeight(isEmoji ? 400 : 850)
    .lineHeight(1)
    .textAlign("CENTER")
    .textAlignVertical("MIDDLE")
    .fillColor(isEmoji ? "#ffffff" : color)
    .fillOpacity(1)
    .strokeColor("#0f172a")
    .strokeOpacity(isEmoji ? 0 : 0.92)
    .strokeWidth(isEmoji ? 0 : Math.max(0.6, fontSize * 0.06))
    .backgroundOpacity(0)
    .pointerWidth(0)
    .pointerHeight(0)
    .minViewScale(1)
    .maxViewScale(1)
    .build();
}

async function cleanupLegacySharedMarkers(items: Item[]): Promise<void> {
  const legacy = items.filter(
    item => item.metadata?.[CONDITION_BADGE_KEY] === true && !cleanedLegacyIds.has(item.id)
  );
  if (!legacy.length) return;
  const ids = legacy.map(item => item.id);
  ids.forEach(id => cleanedLegacyIds.add(id));
  try {
    await OBR.scene.items.deleteItems(ids);
  } catch {
    // Players without item-delete permission simply skip cleanup; local overlays still render.
  }
}

async function renderConditionBadges(sceneItemsSnapshot?: Item[]): Promise<void> {
  const [metadata, local, sceneDpi] = await Promise.all([
    getCachedSceneMetadata(),
    getCachedLocalItems(),
    getCachedSceneDpi()
  ]);
  const items = sceneItemsSnapshot ?? toPlainData(await OBR.scene.items.getItems());

  void cleanupLegacySharedMarkers(items);

  const customRaw = metadata[CUSTOM_CONDITIONS_KEY];
  const custom: PlayerCondition[] = Array.isArray(customRaw) ? customRaw as PlayerCondition[] : [];
  const colorsRaw = metadata[STANDARD_CONDITION_COLORS_KEY];
  const standardColors: Record<string, string> = colorsRaw && typeof colorsRaw === "object"
    ? colorsRaw as Record<string, string>
    : {};
  const iconsRaw = metadata[STANDARD_CONDITION_ICONS_KEY];
  const standardIcons: Record<string, string> = iconsRaw && typeof iconsRaw === "object"
    ? iconsRaw as Record<string, string>
    : {};

  const existing = new Map(local.filter(item => item.id.startsWith(PREFIX)).map(item => [item.id, item]));
  const wanted = new Set<string>();
  const additions: Item[] = [];
  const updates: Array<{ old: Item; next: Item }> = [];
  const replacements = new Set<string>();

  const schedule = (next: Item): void => {
    wanted.add(next.id);
    const oldItem = existing.get(next.id);
    if (!oldItem) {
      additions.push(next);
      return;
    }
    if (oldItem.type !== next.type) {
      replacements.add(next.id);
      additions.push(next);
      return;
    }
    if (!needsUpdate(oldItem, next)) return;
    updates.push({ old: oldItem, next });
  };

  for (const token of items) {
    if (token.layer === "ATTACHMENT" || token.type !== "IMAGE") continue;
    if (!isConditionDisplayEnabled(token.metadata)) continue;

    const rawConditions = token.metadata?.[CONDITIONS_KEY];
    if (!Array.isArray(rawConditions) || rawConditions.length === 0) continue;

    const image = token as Image;
    if (
      !Number.isFinite(image.image.width) || image.image.width <= 0 ||
      !Number.isFinite(image.image.height) || image.image.height <= 0 ||
      !Number.isFinite(image.grid.dpi) || image.grid.dpi <= 0 ||
      !Number.isFinite(sceneDpi) || sceneDpi <= 0 ||
      !Number.isFinite(token.scale.x) || !Number.isFinite(token.scale.y)
    ) continue;

    const tokenWidth = image.image.width / image.grid.dpi * sceneDpi * Math.abs(token.scale.x);
    const tokenHeight = image.image.height / image.grid.dpi * sceneDpi * Math.abs(token.scale.y);
    if (!Number.isFinite(tokenWidth) || !Number.isFinite(tokenHeight) || tokenWidth <= 0 || tokenHeight <= 0) continue;

    const normalized = (rawConditions as PlayerCondition[])
      .filter(entry => entry && typeof entry === "object" && typeof entry.id === "string")
      .map(entry => normalizeCondition(entry, custom, standardColors, standardIcons));
    const markers = visibleConditionMarkers(normalized);
    if (!markers.length) continue;

    const center = imageTokenUnrotatedCenter(
      token.position,
      image.image.width,
      image.image.height,
      image.grid.dpi,
      image.grid.offset,
      sceneDpi,
      token.scale
    );
    const slots = computeConditionBadgeLayout(
      center,
      tokenWidth,
      tokenHeight,
      sceneDpi,
      token.scale,
      markers.length
    );

    markers.forEach((marker, index) => {
      const slot = slots[index];
      const width = marker.isEmoji
        ? slot.size
        : Math.max(slot.size, slot.size * (0.65 + marker.symbol.length * 0.34));
      const label = makeConditionLabel(
        markerId(token.id, marker.id),
        marker.name,
        { x: slot.x, y: slot.y },
        width,
        slot.size,
        marker.symbol,
        marker.color,
        marker.isEmoji,
        token.zIndex + 35 + index
      );
      schedule({
        ...label,
        attachedTo: token.id,
        disableAttachmentBehavior: ["ROTATION"],
        disableHit: true,
        locked: true
      });
    });
  }

  const removals = [...existing.keys()].filter(id => !wanted.has(id) || replacements.has(id));
  if (removals.length) {
    await OBR.scene.local.deleteItems(removals);
    const removed = new Set(removals);
    cachedLocalItems = (cachedLocalItems ?? []).filter(item => !removed.has(item.id));
  }
  if (updates.length) {
    const nextById = new Map(updates.map(({ next }) => [next.id, next]));
    await OBR.scene.local.updateItems(updates.map(({ old }) => old), drafts => {
      drafts.forEach(draft => {
        const next = nextById.get(draft.id);
        if (next) Object.assign(draft as unknown as Item, next);
      });
    });
    const updatedById = new Map(updates.map(({ next }) => [next.id, next]));
    cachedLocalItems = (cachedLocalItems ?? []).map(item => updatedById.get(item.id) ?? item);
  }
  if (additions.length) {
    await OBR.scene.local.addItems(additions);
    const cachedIds = new Set((cachedLocalItems ?? []).map(item => item.id));
    cachedLocalItems = [...(cachedLocalItems ?? []), ...additions.filter(item => !cachedIds.has(item.id))];
  }
}

let renderInFlight: Promise<void> | null = null;
let renderRequested = false;
let pendingSnapshot: Item[] | undefined;

export function syncConditionBadges(sceneItemsSnapshot?: Item[]): Promise<void> {
  renderRequested = true;
  if (sceneItemsSnapshot) pendingSnapshot = sceneItemsSnapshot;
  if (!renderInFlight) {
    renderInFlight = (async () => {
      while (renderRequested) {
        renderRequested = false;
        const latest = pendingSnapshot;
        pendingSnapshot = undefined;
        await renderConditionBadges(latest);
      }
    })()
      .catch(error => console.warn("Could not synchronize condition badges", error))
      .finally(() => {
        renderInFlight = null;
        if (renderRequested) void syncConditionBadges();
      });
  }
  return renderInFlight;
}
