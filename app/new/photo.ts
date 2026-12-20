/** Shrink a phone photo to a JPEG that reads well but uploads fast. */
export async function shrinkPhoto(file: File, maxSide = 1600): Promise<{ base64: string; url: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL("image/jpeg", 0.85);
  return { base64: url.split(",")[1], url };
}

/**
 * Cut a tall shelf photo into overlapping horizontal strips at higher resolution,
 * so small items on each shelf get far more pixels than in the whole-photo view.
 */
export async function photoStrips(file: File, count = 3, width = 1400): Promise<string[]> {
  const bitmap = await createImageBitmap(file);
  const overlap = 0.12;
  const bandH = bitmap.height / (count - (count - 1) * overlap);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const sy = Math.max(0, Math.round(i * bandH * (1 - overlap)));
    const sh = Math.min(bitmap.height - sy, Math.round(bandH));
    const scale = Math.min(1, width / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(sh * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, sy, bitmap.width, sh, 0, 0, canvas.width, canvas.height);
    out.push(canvas.toDataURL("image/jpeg", 0.8).split(",")[1]);
  }
  bitmap.close();
  return out;
}
