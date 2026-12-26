export const fitGameViewport = (width: number, height: number): { width: number; height: number } => ({
  width: Math.min(width, height * 4 / 3),
  height: Math.min(height, width * 20 / 9),
});
