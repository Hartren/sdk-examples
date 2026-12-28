/**
 * Placement of the floating Assistant iframe inside the host stage.
 * The Assistant may move anywhere over the stage (viewer and Reporting iframe), but stays fully visible.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export function clampPosition(position: Point, frame: Size, stage: Size): Point {
  const maxX = Math.max(0, stage.width - frame.width);
  const maxY = Math.max(0, stage.height - frame.height);
  return {
    x: Math.min(maxX, Math.max(0, position.x)),
    y: Math.min(maxY, Math.max(0, position.y)),
  };
}

export function moveBy(position: Point, dx: number, dy: number, frame: Size, stage: Size): Point {
  return clampPosition({ x: position.x + dx, y: position.y + dy }, frame, stage);
}

export function clampSize(size: Size, min: Size, max: Size): Size {
  return {
    width: Math.min(Math.max(size.width, min.width), Math.max(min.width, max.width)),
    height: Math.min(Math.max(size.height, min.height), Math.max(min.height, max.height)),
  };
}
