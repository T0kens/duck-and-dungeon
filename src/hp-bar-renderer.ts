import {
  statBadgeWidth,
  hpLabelUnit,
  hpLabelWidth,
  imageTokenUnrotatedCenter,
  TOKEN_HP_LABEL_HEIGHT_RATIO,
  TOKEN_HP_BOTTOM_INSET_RATIO,
  TOKEN_STAT_BADGE_SIZE_RATIO,
  TOKEN_BADGE_TO_HP_GAP_RATIO,
  TOKEN_BADGE_GAP_RATIO
} from "./stat-badge-geometry";
import {
  formatStatBadgeText,
  hpFillCommands,
  roundedRectCommands,
  shieldCommands,
  type StatBadgeVariant
} from "./stat-badge-image";
import { needsUpdate, toPlainData } from "./overlay-item-comparison";
import OBR, { buildLabel, buildPath } from "@owlbear-rodeo/sdk";
import type { Image, Item, Label, Path, PathCommand } from "@owlbear-rodeo/sdk";
import {
  PLAYER_HP_BAR_VISIBILITY_KEY,
  PLAYER_HP_NUMBERS_VISIBILITY_KEY,
  PLAYER_HP_BAR_DATA_KEY,
  PLAYER_AC_DATA_KEY,
  PLAYER_HEIGHT_DATA_KEY
} from "./constants";
import { getSharedCombatStatsMap } from "./combat-runtime";
import { mergeLegacyCombatStats, type CombatStats } from "./combat-stats";

const PREFIX = "duck-and-dungeon-stat-bubble-";
const LEGACY_PREFIXES: string[] = [];
const COLORS = {
  track: "#18181b",
  trackBorder: "#e2e8f0",
  hpFill: "#d94b4b",
  temp: "#059669",
  tempBorder: "#d1fae5",
  ac: "#1d4ed8",
  acBorder: "#dbeafe",
  height: "#334155",
  heightBorder: "#e2e8f0",
  text: "#ffffff"
};

// Local overlay items and grid DPI change far less often than Token geometry.
let cachedLocalItems: Item[] | null = null;
let offLocalItemsChange: (() => void) | undefined;
let cachedSceneDpi: number | undefined;
let offGridChange: (() => void) | undefined;
let cachedSceneMetadata: Record<string, unknown> | null = null;
let offMetadataChange: (() => void) | undefined;
let cachedPlayerRole: "GM" | "PLAYER" | null = null;
let renderDiagnosticCount = 0;
let lastRenderDiagnosticAt = 0;

async function getCachedSceneMetadata(): Promise<Record<string, unknown>> {
  if (cachedSceneMetadata === null) {
    cachedSceneMetadata = toPlainData(await OBR.scene.getMetadata());
    offMetadataChange = OBR.scene.onMetadataChange(metadata => {
      cachedSceneMetadata = toPlainData(metadata);
    });
  }
  return cachedSceneMetadata;
}

async function getCachedPlayerRole(): Promise<"GM" | "PLAYER"> {
  if (cachedPlayerRole === null) cachedPlayerRole = await OBR.player.getRole();
  return cachedPlayerRole;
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

export function resetHpBarRendererCache(): void {
  offLocalItemsChange?.();
  offGridChange?.();
  offMetadataChange?.();
  offLocalItemsChange = undefined;
  offGridChange = undefined;
  offMetadataChange = undefined;
  cachedLocalItems = null;
  cachedSceneDpi = undefined;
  cachedSceneMetadata = null;
  cachedPlayerRole = null;
}

function displayId(tokenId: string, key: string) {
  return `${PREFIX}${key}-${tokenId}`;
}

function makeVectorPath(
  id: string,
  name: string,
  center: { x: number; y: number },
  commands: PathCommand[],
  fillColor: string,
  fillOpacity: number,
  strokeColor: string,
  strokeOpacity: number,
  strokeWidth: number,
  zIndex: number
): Path {
  return buildPath()
    .id(id)
    .name(name)
    .position(center)
    .rotation(0)
    .scale({ x: 1, y: 1 })
    .layer("POINTER")
    .zIndex(zIndex)
    .locked(true)
    .visible(true)
    .disableHit(true)
    .disableAutoZIndex(true)
    .commands(commands)
    .fillRule("nonzero")
    .fillColor(fillColor)
    .fillOpacity(fillOpacity)
    .strokeColor(strokeColor)
    .strokeOpacity(strokeOpacity)
    .strokeWidth(strokeWidth)
    .strokeDash([])
    .build();
}

function makeOverlayText(
  id: string,
  name: string,
  center: { x: number; y: number },
  width: number,
  height: number,
  text: string,
  fontSize: number,
  zIndex: number
): Label {
  // Owlbear Label items anchor at bottom-center (y is the bottom edge of the box),
  // so shift downward by height / 2 to align the text's vertical center with `center.y`.
  return buildLabel()
    .id(id)
    .name(name)
    .position({ x: center.x, y: center.y + height / 2 })
    .rotation(0)
    .scale({ x: 1, y: 1 })
    .layer("POINTER")
    .zIndex(zIndex)
    .locked(true)
    .visible(true)
    .disableHit(true)
    .disableAutoZIndex(true)
    .plainText(text)
    .width(width)
    .height(height)
    .padding(0)
    .fontFamily("Roboto")
    .fontSize(fontSize)
    .fontWeight(800)
    .lineHeight(1)
    .textAlign("CENTER")
    .textAlignVertical("MIDDLE")
    .fillColor(COLORS.text)
    .fillOpacity(1)
    .backgroundOpacity(0)
    .strokeOpacity(0)
    .strokeWidth(0)
    .pointerWidth(0)
    .pointerHeight(0)
    .minViewScale(1)
    .maxViewScale(1)
    .build();
}

async function renderHpBars(sceneItemsSnapshot?: Item[]): Promise<void> {
  const renderStartedAt = performance.now();
  renderDiagnosticCount++;
  const [metadata, role] = await Promise.all([getCachedSceneMetadata(), getCachedPlayerRole()]);
  let playerHpValues: Record<string, unknown> = {};
  let playerAcValues: Record<string, unknown> = {};
  let playerHeightValues: Record<string, unknown> = {};
  let gmStats: Record<string, CombatStats> = {};

  const rawAcMap = metadata[PLAYER_AC_DATA_KEY];
  if (rawAcMap && typeof rawAcMap === "object") {
    playerAcValues = rawAcMap as Record<string, unknown>;
  }
  const rawHeightMap = metadata[PLAYER_HEIGHT_DATA_KEY];
  if (rawHeightMap && typeof rawHeightMap === "object") {
    playerHeightValues = rawHeightMap as Record<string, unknown>;
  }

  if (role === "GM") {
    const sharedStats = await getSharedCombatStatsMap(metadata);
    gmStats = mergeLegacyCombatStats(
      sharedStats,
      metadata[PLAYER_HP_BAR_DATA_KEY],
      metadata[PLAYER_AC_DATA_KEY],
      metadata[PLAYER_HEIGHT_DATA_KEY]
    );
    playerHpValues = Object.fromEntries(
      Object.entries(gmStats)
        .filter(([, stats]) => !!stats.hp)
        .map(([id, stats]) => [id, stats.hp])
    );
  } else {
    const sharedStats = await getSharedCombatStatsMap(metadata);
    const merged = mergeLegacyCombatStats(
      sharedStats,
      metadata[PLAYER_HP_BAR_DATA_KEY],
      metadata[PLAYER_AC_DATA_KEY],
      metadata[PLAYER_HEIGHT_DATA_KEY]
    );
    playerHpValues = Object.fromEntries(
      Object.entries(merged)
        .filter(([, stats]) => !!stats.hp)
        .map(([id, stats]) => [id, stats.hp])
    );
  }

  const validAcValues = new Map<string, number>(
    Object.entries(playerAcValues).filter((entry): entry is [string, number] =>
      typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] >= 0
    )
  );

  const validHeightValues = new Map<string, number>(
    Object.entries(
      role === "GM"
        ? Object.fromEntries(Object.entries(gmStats).map(([id, stats]) => [id, stats.height]))
        : playerHeightValues
    ).filter((entry): entry is [string, number] =>
      typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] !== 0
    )
  );

  const validPlayerHpValues = new Map<string, { current: number; maximum: number; temporary: number }>();
  for (const [id, value] of Object.entries(playerHpValues)) {
    if (!value || typeof value !== "object") continue;
    const hp = value as { current?: unknown; maximum?: unknown; temporary?: unknown };
    const temporary = hp.temporary === undefined ? 0 : hp.temporary;
    if (typeof hp.current === "number" && Number.isFinite(hp.current) && hp.current >= 0 &&
        typeof hp.maximum === "number" && Number.isFinite(hp.maximum) && hp.maximum > 0 &&
        typeof temporary === "number" && Number.isFinite(temporary) && temporary >= 0) {
      validPlayerHpValues.set(id, { current: hp.current, maximum: hp.maximum, temporary });
    }
  }

  const tokenIds = [...new Set([
    ...validPlayerHpValues.keys(),
    ...validAcValues.keys(),
    ...validHeightValues.keys(),
    ...Object.keys(gmStats)
  ])];
  const local = await getCachedLocalItems();
  const existing = new Map(local
    .filter(item =>
      item.id.startsWith(PREFIX) ||
      LEGACY_PREFIXES.some(prefix => item.id.startsWith(prefix))
    )
    .map(item => [item.id, item]));

  if (!tokenIds.length) {
    if (existing.size) {
      const existingIds = [...existing.keys()];
      await OBR.scene.local.deleteItems(existingIds);
      const removed = new Set(existingIds);
      cachedLocalItems = (cachedLocalItems ?? []).filter(item => !removed.has(item.id));
    }
    return;
  }

  const tokenIdSet = new Set(tokenIds);
  const tokens = sceneItemsSnapshot
    ? sceneItemsSnapshot.filter(item => tokenIdSet.has(item.id))
    : toPlainData(await OBR.scene.items.getItems(tokenIds));
  const tokenById = new Map(tokens.map(token => [token.id, token]));
  const sceneDpi = await getCachedSceneDpi();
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

  for (const tokenId of tokenIds) {
    const token = tokenById.get(tokenId);
    if (!token || token.layer === "ATTACHMENT") continue;
    if (token.type !== "IMAGE") continue;

    const image = token as Image;
    if (
      !Number.isFinite(image.image.width) || image.image.width <= 0 ||
      !Number.isFinite(image.image.height) || image.image.height <= 0 ||
      !Number.isFinite(image.grid.dpi) || image.grid.dpi <= 0 ||
      !Number.isFinite(sceneDpi) || sceneDpi <= 0 ||
      !Number.isFinite(token.scale.x) || !Number.isFinite(token.scale.y)
    ) continue;

    const baseTokenWidth = image.image.width / image.grid.dpi * sceneDpi;
    const baseTokenHeight = image.image.height / image.grid.dpi * sceneDpi;
    const tokenWidth = baseTokenWidth * Math.abs(token.scale.x);
    const tokenHeight = baseTokenHeight * Math.abs(token.scale.y);
    if (!Number.isFinite(tokenWidth) || !Number.isFinite(tokenHeight) ||
        tokenWidth <= 0 || tokenHeight <= 0) continue;

    // Recover true unrotated center so tall standees anchor accurately at their bottom rim.
    const tokenCenter = imageTokenUnrotatedCenter(
      token.position,
      image.image.width,
      image.image.height,
      image.grid.dpi,
      image.grid.offset,
      sceneDpi,
      token.scale
    );
    const referenceOffsetToWorld = (offsetX: number, offsetY: number) => ({
      x: tokenCenter.x + offsetX,
      y: tokenCenter.y + offsetY
    });
    const referenceHalfHeight = tokenHeight / 2;

    const exactStats = role === "GM" ? gmStats[tokenId] : undefined;
    const playerHp = validPlayerHpValues.get(tokenId);
    const tokenShowHpBar = role === "GM" || token.metadata?.[PLAYER_HP_BAR_VISIBILITY_KEY] !== false;
    const hp = tokenShowHpBar ? (role === "GM" ? exactStats?.hp ?? playerHp : playerHp) : undefined;
    const hasHp = !!hp;
    const acValue = role === "GM" ? exactStats?.ac ?? validAcValues.get(tokenId) : validAcValues.get(tokenId);
    const hasAc = acValue !== null && acValue !== undefined;
    const heightValue = role === "GM" ? exactStats?.height ?? validHeightValues.get(tokenId) : validHeightValues.get(tokenId);
    const hasHeight = typeof heightValue === "number" && Number.isFinite(heightValue) && heightValue !== 0;

    // Keep the HP bar strictly inside the token's bottom rim so Owlbear's
    // Edit Text label (which renders below the token) never overlaps it.
    const unit = hpLabelUnit(sceneDpi, token.scale.x, token.scale.y);
    const barWidth = hpLabelWidth(unit, tokenWidth);
    const barHeight = unit * TOKEN_HP_LABEL_HEIGHT_RATIO;
    const hpBottomInset = Math.min(unit * TOKEN_HP_BOTTOM_INSET_RATIO, tokenHeight * 0.03);
    const hpBarTopY = referenceHalfHeight - hpBottomInset - barHeight;
    const badgeToBarGap = unit * TOKEN_BADGE_TO_HP_GAP_RATIO;

    const scheduleAttached = (item: Item) => schedule({
      ...item,
      attachedTo: tokenId,
      disableAttachmentBehavior: ["ROTATION"],
      disableHit: true,
      locked: true
    });

    if (hp) {
      const hpCenter = referenceOffsetToWorld(0, referenceHalfHeight - hpBottomInset - barHeight / 2);
      const trackStroke = Math.max(0.8, barHeight * 0.055);
      const trackRadius = barHeight * 0.30;
      const trackCommands = roundedRectCommands(barWidth, barHeight, trackRadius);
      scheduleAttached(makeVectorPath(
        displayId(tokenId, "hp-label"),
        "Combat HP Track",
        hpCenter,
        trackCommands,
        COLORS.track,
        0.90,
        COLORS.trackBorder,
        0.38,
        trackStroke,
        token.zIndex + 30
      ));

      const fillPad = Math.max(1, barHeight * 0.12);
      const fillCommands = hpFillCommands(
        Math.max(0, barWidth - fillPad * 2),
        Math.max(1, barHeight - fillPad * 2),
        hp.current,
        hp.maximum
      );
      if (fillCommands) {
        scheduleAttached(makeVectorPath(
          displayId(tokenId, "hp-fill"),
          "Combat HP Fill",
          hpCenter,
          fillCommands,
          COLORS.hpFill,
          0.96,
          COLORS.hpFill,
          0,
          0,
          token.zIndex + 31
        ));
      }

      const showHpNumbers = role === "GM" || token.metadata?.[PLAYER_HP_NUMBERS_VISIBILITY_KEY] !== false;
      if (showHpNumbers) {
        const hpText = `${hp.current} / ${hp.maximum}`;
        const hpFontSize = Math.min(barHeight * 0.62, barWidth / (hpText.length * 0.56 + 0.6));
        scheduleAttached(makeOverlayText(
          displayId(tokenId, "hp-number"),
          "Combat HP Number",
          hpCenter,
          barWidth,
          barHeight,
          hpText,
          hpFontSize,
          token.zIndex + 32
        ));
      }
    }

    const indicators: Array<{
      key: Exclude<StatBadgeVariant, "default">;
      color: string;
      borderColor: string;
      value: string;
    }> = [];
    const temporaryHp = hp?.temporary ?? 0;
    if (hasHeight) indicators.push({ key: "height", color: COLORS.height, borderColor: COLORS.heightBorder, value: `${heightValue}′` });
    if (temporaryHp > 0) indicators.push({ key: "thp", color: COLORS.temp, borderColor: COLORS.tempBorder, value: String(temporaryHp) });
    if (hasAc) indicators.push({ key: "ac", color: COLORS.ac, borderColor: COLORS.acBorder, value: String(acValue) });

    if (indicators.length) {
      const preferredSize = unit * TOKEN_STAT_BADGE_SIZE_RATIO;
      const preferredWidths = indicators.map(indicator =>
        statBadgeWidth(indicator.key, indicator.value, preferredSize)
      );
      const preferredGap = preferredSize * TOKEN_BADGE_GAP_RATIO;
      const preferredGroupWidth =
        preferredWidths.reduce((sum, width) => sum + width, 0) +
        (indicators.length - 1) * preferredGap;
      const fit = Math.min(1, barWidth / preferredGroupWidth);
      const badgeSize = preferredSize * fit;
      const badgeGap = preferredGap * fit;
      const widths = preferredWidths.map(width => width * fit);
      const groupWidth = widths.reduce((sum, width) => sum + width, 0) + (indicators.length - 1) * badgeGap;
      let nextLeft = barWidth / 2 - groupWidth;
      const badgeLocalY = hasHp
        ? hpBarTopY - badgeToBarGap - badgeSize / 2
        : referenceHalfHeight - hpBottomInset - badgeSize / 2;

      indicators.forEach((indicator, index) => {
        const width = widths[index];
        const localX = nextLeft + width / 2;
        nextLeft += width + badgeGap;
        const position = referenceOffsetToWorld(localX, badgeLocalY);
        const badgeStroke = Math.max(0.8, badgeSize * 0.06);
        const commands = indicator.key === "ac"
          ? shieldCommands(width, badgeSize)
          : roundedRectCommands(width, badgeSize, badgeSize / 2);

        scheduleAttached(makeVectorPath(
          displayId(tokenId, indicator.key),
          "Combat Stat Badge",
          position,
          commands,
          indicator.color,
          0.95,
          indicator.borderColor,
          0.88,
          badgeStroke,
          token.zIndex + 33
        ));

        const text = formatStatBadgeText(indicator.value, indicator.key);
        const textFontSize = Math.min(
          badgeSize * (indicator.key === "ac" ? 0.50 : 0.48),
          width / (text.length * 0.58 + 0.45)
        );
        const textCenter = {
          x: position.x + (indicator.key === "height" && text.endsWith("′") ? badgeSize * 0.025 : 0),
          y: position.y + (indicator.key === "ac" ? -badgeSize * 0.04 : 0)
        };
        scheduleAttached(makeOverlayText(
          displayId(tokenId, `${indicator.key}-text`),
          "Combat Stat Value",
          textCenter,
          width,
          badgeSize,
          text,
          textFontSize,
          token.zIndex + 34
        ));
      });
    }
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

  const diagnosticNow = performance.now();
  if (diagnosticNow - lastRenderDiagnosticAt >= 1000) {
    console.info("[Combat Stats Diagnostic] render summary", {
      renderCount: renderDiagnosticCount,
      durationMs: Number((diagnosticNow - renderStartedAt).toFixed(2)),
      role,
      sceneSnapshotProvided: !!sceneItemsSnapshot,
      sceneItems: sceneItemsSnapshot?.length ?? null,
      trackedTokens: tokenIds.length,
      localOverlayItems: existing.size,
      updates: updates.length,
      additions: additions.length,
      removals: removals.length
    });
    renderDiagnosticCount = 0;
    lastRenderDiagnosticAt = diagnosticNow;
  }
}

let renderInFlight: Promise<void> | null = null;
let renderRequested = false;
let pendingSceneItemsSnapshot: Item[] | undefined;

export function syncPlayerHpBars(sceneItemsSnapshot?: Item[]): Promise<void> {
  renderRequested = true;
  if (sceneItemsSnapshot) pendingSceneItemsSnapshot = sceneItemsSnapshot;

  if (!renderInFlight) {
    renderInFlight = (async () => {
      while (renderRequested) {
        renderRequested = false;
        const latestSceneItems = pendingSceneItemsSnapshot;
        pendingSceneItemsSnapshot = undefined;
        await renderHpBars(latestSceneItems);
      }
    })()
      .catch(error => {
        console.error("[Combat Stats Diagnostic] renderer failed", error);
        console.warn("Could not synchronize combat stat displays", error);
      })
      .finally(() => {
        renderInFlight = null;
        if (renderRequested) void syncPlayerHpBars();
      });
  }

  return renderInFlight;
}
