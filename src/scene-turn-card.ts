import OBR, { buildLabel, buildShape } from "@owlbear-rodeo/sdk";
import type { Item } from "@owlbear-rodeo/sdk";
import { CONDITIONS_KEY, PLAYER_COMBAT_STATS_DATA_KEY, PLAYER_HP_BAR_VISIBILITY_KEY, type ActiveTurn, type PlayerCondition } from "./constants";
import type { CombatStats } from "./combat-stats";

const prefix = "duck-and-dungeon-screen-card-";
let turn: ActiveTurn | null = null;
let timer = 0;
let epoch = 0;
let busy = false;
let signature = "";
let owned: string[] = [];

export function sceneCardControlsWidth() { return 112; }
export function sceneCardWidth(viewport: number) {
  return Math.min(680, Math.max(320, Math.round(viewport * 0.42)), Math.max(280, viewport - 24));
}

async function render(version: number) {
  if (!turn || busy) return;
  busy = true;
  try {
    const active = turn;
    const [scale, viewport, metadata, items, role] = await Promise.all([
      OBR.viewport.getScale(), OBR.viewport.getWidth(), OBR.scene.getMetadata(),
      OBR.scene.items.getItems([active.tokenId]), OBR.player.getRole()
    ]);
    const token = items[0];
    if (!token || version !== epoch || !Number.isFinite(scale) || scale <= 0) return;
    const width = sceneCardWidth(viewport);
    const left = Math.round((viewport - width) / 2);
    const origin = await OBR.viewport.inverseTransformPoint({x: left, y: 60});
    const shared = metadata[PLAYER_COMBAT_STATS_DATA_KEY] as Record<string, CombatStats> | undefined;
    const stats = shared?.[active.tokenId];
    const visible = role === "GM" || metadata[PLAYER_HP_BAR_VISIBILITY_KEY] === true;
    const conditions = Array.isArray(token.metadata?.[CONDITIONS_KEY])
      ? (token.metadata[CONDITIONS_KEY] as PlayerCondition[]).map(c => c.name).join(" · ") : "";
    const lines = [
      active.name,
      [stats?.ac != null ? "AC " + stats.ac : "", stats?.height ? "Height " + stats.height + "′" : "",
       visible && stats?.hp?.temporary ? "THP " + stats.hp.temporary : ""].filter(Boolean).join("    ·    "),
      visible && stats?.hp ? "♥ HP " + stats.hp.current + " / " + stats.hp.maximum +
        (stats.hp.current === 0 ? "    ✓ " + (stats.deathSaves?.successes ?? 0) + "  ✕ " + (stats.deathSaves?.failures ?? 0) : "") : "",
      conditions
    ];
    const height = 112;
    const key = JSON.stringify([origin, scale, width, lines]);
    if (key === signature) return;
    const pos = (x: number, y: number) => ({x: origin.x + x / scale, y: origin.y + y / scale});
    const background = buildShape().id(prefix + "bg").name("Turn Card")
      .layer("POINTER").position(pos(width / 2, height / 2))
      .width(width / scale).height(height / scale).shapeType("RECTANGLE")
      .fillColor("#18232e").fillOpacity(0.96).strokeColor("#4c6070").strokeWidth(1 / scale)
      .locked(true).disableHit(true).disableAutoZIndex(true).zIndex(100000).build();
    const next: Item[] = [background];
    lines.forEach((line, index) => {
      if (!line) return;
      next.push(buildLabel().id(prefix + index).name("Turn Card Text")
        .layer("POINTER").position(pos((width - 116) / 2 + 8, 15 + index * 26))
        .width((width - 132) / scale).height(24 / scale)
        .plainText(line.slice(0, 120)).fontSize((index === 0 ? 16 : 11) / scale)
        .fontWeight(index === 0 ? 750 : 600).textAlign("LEFT").textAlignVertical("MIDDLE")
        .fillColor("#e2e8f0").backgroundOpacity(0).pointerWidth(0).pointerHeight(0)
        .padding(0).locked(true).disableHit(true).disableAutoZIndex(true).zIndex(100001).build());
    });
    if (version !== epoch) return;
    const ids = next.map(item => item.id);
    const previous = new Set(owned);
    const removed = owned.filter(id => !ids.includes(id));
    if (removed.length) await OBR.scene.local.deleteItems(removed).catch(() => undefined);
    const updates = next.filter(item => previous.has(item.id));
    const additions = next.filter(item => !previous.has(item.id));
    if (version !== epoch) return;
    if (updates.length) {
      const byId = new Map(updates.map(item => [item.id, item]));
      await OBR.scene.local.updateItems(updates.map(item => item.id), drafts => {
        for (const draft of drafts) {
          const item = byId.get(draft.id);
          if (item) Object.assign(draft, item);
        }
      });
    }
    if (version !== epoch) return;
    if (additions.length) await OBR.scene.local.addItems(additions);
    owned = ids;
    signature = key;
    if (version !== epoch) {
      await OBR.scene.local.deleteItems(ids).catch(() => undefined);
      owned = [];
    }
  } catch (error) { console.warn("Scene turn card update failed", error); }
  finally { busy = false; }
}

export function showSceneTurnCard(next: ActiveTurn | null) {
  if (turn?.tokenId === next?.tokenId && turn?.updatedAt === next?.updatedAt) return;
  turn = next;
  epoch++;
  signature = "";
  if (timer) window.clearInterval(timer);
  timer = 0;
  if (!next) {
    const ids = owned;
    owned = [];
    if (ids.length) void OBR.scene.local.deleteItems(ids).catch(() => undefined);
    return;
  }
  const version = epoch;
  void render(version);
  timer = window.setInterval(() => void render(version), 200);
}
