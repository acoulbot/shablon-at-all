export function resolveImageSrc(image: string): string {
  if (image.startsWith("/api/")) return image;
  if (image.startsWith("/uploads/")) return `/api${image}`;
  if (image.startsWith("/")) return `/api/static${image}`;
  return image;
}
