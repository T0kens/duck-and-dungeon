import type { Item, Image, Shape, Text, Label, Path } from "@owlbear-rodeo/sdk";

// Owlbear SDK callback values can be revocable proxies. Copy them synchronously
// while the callback/API result is still valid, before caching or awaiting work.
export function toPlainData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function needsUpdate(oldItem: Item, nextItem: Item): boolean {
  if (oldItem.type !== nextItem.type) return true;
  if (
    oldItem.zIndex !== nextItem.zIndex ||
    oldItem.disableHit !== nextItem.disableHit ||
    oldItem.locked !== nextItem.locked ||
    oldItem.rotation !== nextItem.rotation ||
    oldItem.scale?.x !== nextItem.scale?.x ||
    oldItem.scale?.y !== nextItem.scale?.y ||
    oldItem.position.x !== nextItem.position.x ||
    oldItem.position.y !== nextItem.position.y ||
    oldItem.attachedTo !== nextItem.attachedTo ||
    oldItem.layer !== nextItem.layer ||
    JSON.stringify(oldItem.disableAttachmentBehavior ?? []) !== JSON.stringify(nextItem.disableAttachmentBehavior ?? [])
  ) return true;

  if (oldItem.type === "IMAGE" && nextItem.type === "IMAGE") {
    const a = oldItem as Image, b = nextItem as Image;
    return a.image.url !== b.image.url || a.grid.dpi !== b.grid.dpi ||
      a.grid.offset.x !== b.grid.offset.x || a.grid.offset.y !== b.grid.offset.y;
  }

  if (oldItem.type === "SHAPE" && nextItem.type === "SHAPE") {
    const oldShape = oldItem as Shape;
    const nextShape = nextItem as Shape;
    return oldShape.width !== nextShape.width ||
      oldShape.height !== nextShape.height ||
      oldShape.shapeType !== nextShape.shapeType ||
      JSON.stringify(oldShape.style) !== JSON.stringify(nextShape.style);
  }

  if (oldItem.type === "TEXT" && nextItem.type === "TEXT") {
    const oldText = oldItem as Text;
    const nextText = nextItem as Text;
    return JSON.stringify(oldText.text) !== JSON.stringify(nextText.text);
  }

  if (oldItem.type === "PATH" && nextItem.type === "PATH") {
    const oldPath = oldItem as Path;
    const nextPath = nextItem as Path;
    return oldPath.fillRule !== nextPath.fillRule ||
      JSON.stringify(oldPath.commands) !== JSON.stringify(nextPath.commands) ||
      JSON.stringify(oldPath.style) !== JSON.stringify(nextPath.style);
  }

  if (oldItem.type === "LABEL" && nextItem.type === "LABEL") {
    const oldLabel = oldItem as Label;
    const nextLabel = nextItem as Label;
    return oldLabel.text.width !== nextLabel.text.width ||
      oldLabel.text.height !== nextLabel.text.height ||
      JSON.stringify(oldLabel.text) !== JSON.stringify(nextLabel.text) ||
      JSON.stringify(oldLabel.style) !== JSON.stringify(nextLabel.style);
  }

  return true;
}

