import OBR from "@owlbear-rodeo/sdk";
import { OVERLAY_MODAL_ID, type ActiveTurn } from "./constants";

const CHANNEL = "duck-and-dungeon/turn-overlay";
const CARD_ID = "com.duck-and-dungeon/your-turn-card";
let pendingTurn: ActiveTurn | null = null;
let cardOpen = false;
let cardReady = false;
let registered = false;
let work = Promise.resolve();
let lastHeight = 0;
let removedOldToggle = false;
let lastViewportWidth = 0;
let observedViewportWidth = 0;
let resizeTimer = 0;
let resizeCheckPending = false;
let cardCollapsed = false;

function send(type: string, extra: Record<string, unknown> = {}) {
  void OBR.broadcast.sendMessage(CHANNEL, { type, ...extra }, { destination: "LOCAL" })
    .catch(error => console.warn("Could not update turn card", error));
}

function enqueue(task: () => Promise<void>) {
  work = work.catch(() => undefined).then(task).catch(error => {
    console.warn("Could not update turn popover", error);
  });
  return work;
}

function register() {
  if (registered) return;
  registered = true;
  OBR.broadcast.onMessage(CHANNEL, event => {
    const message = event.data as { type?: string; height?: number };
    if (message.type === "READY") {
      cardReady = true;
      if (pendingTurn) send("SHOW", { turn: pendingTurn });
    } else if (message.type === "COLLAPSED") {
      cardCollapsed = (message as { collapsed?: boolean }).collapsed === true;
    } else if (message.type === "SIZE") {
      cardCollapsed = (message as { collapsed?: boolean }).collapsed === true;
      const height = Math.max(38, Math.min(330, Math.ceil(message.height ?? 0)));
      if (!Number.isFinite(height) || height === lastHeight) return;
      lastHeight = height;
      void enqueue(async () => {
        if (cardOpen && lastHeight === height) await OBR.popover.setHeight(CARD_ID, height);
      });
    }
  });
}

async function openAtWidth(width: number) {
  const url = new URL("overlay.html", window.location.href);
  url.searchParams.set("v", "0.1.0-card2");
  if (cardCollapsed) url.searchParams.set("collapsed", "1");
  await OBR.popover.open({
    id: CARD_ID, url: url.toString(),
    width: Math.min(540, Math.max(1, width - 20)), height: cardCollapsed ? 38 : (lastHeight || 160),
    anchorReference: "POSITION", anchorPosition: { left: Math.round(width / 2), top: 60 },
    anchorOrigin: { horizontal: "CENTER", vertical: "TOP" },
    transformOrigin: { horizontal: "CENTER", vertical: "TOP" },
    hidePaper: true, disableClickAway: true
  });
  cardOpen = true;
  lastViewportWidth = observedViewportWidth = width;
}

function watchViewport() {
  if (resizeTimer) return;
  // The popover's own iframe does not receive the host viewport resize.
  resizeTimer = window.setInterval(async () => {
    if (!pendingTurn || resizeCheckPending) return;
    resizeCheckPending = true;
    try {
      const width = await OBR.viewport.getWidth();
      if (!Number.isFinite(width) || width <= 0) return;
      if (!cardOpen) {
        await enqueue(async () => {
          if (pendingTurn && !cardOpen) await openAtWidth(width);
        });
        return;
      }
      if (width !== observedViewportWidth) { observedViewportWidth = width; return; }
      if (width === lastViewportWidth) return;
      await enqueue(async () => {
        if (!cardOpen || !pendingTurn || observedViewportWidth !== width) return;
        cardReady = false;
        await OBR.popover.close(CARD_ID);
        cardOpen = false;
        if (pendingTurn) await openAtWidth(width);
      });
    } catch (error) { console.warn("Could not recenter turn card", error); }
    finally { resizeCheckPending = false; }
  }, 500);
}

export async function openTurnOverlay(turn: ActiveTurn) {
  register();
  if (pendingTurn?.tokenId === turn.tokenId && pendingTurn.updatedAt === turn.updatedAt) return;
  pendingTurn = turn;
  await enqueue(async () => {
    if (!pendingTurn) return;
    if (!cardOpen) {
      if (!removedOldToggle) {
        try { await OBR.popover.close("com.duck-and-dungeon/turn-toggle"); } catch { /* No old toggle. */ }
        removedOldToggle = true;
      }
      const width = await OBR.viewport.getWidth();
      await openAtWidth(width);
      watchViewport();
    }
    if (cardReady && pendingTurn) send("SHOW", { turn: pendingTurn });
  });
}

export async function closeTurnOverlay() {
  pendingTurn = null;
  await enqueue(async () => {
    if (pendingTurn) return;
    cardReady = false;
    lastHeight = 0;
    cardCollapsed = false;
    if (resizeTimer) window.clearInterval(resizeTimer);
    resizeTimer = 0;
    if (!cardOpen) return;
    cardOpen = false;
    try { await OBR.popover.close(CARD_ID); } catch { /* Already closed. */ }
  });
}

export async function disposeTurnOverlay() {
  await closeTurnOverlay();
  try { await OBR.modal.close(OVERLAY_MODAL_ID); } catch { /* No legacy modal. */ }
}

export async function prepareTurnOverlay() { register(); }
