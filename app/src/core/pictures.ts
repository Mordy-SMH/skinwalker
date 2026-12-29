/** Pictures in one message, at most. */
export const MOST_PICTURES = 10;
/** Bytes of one picture, at most. The page makes them smaller than this. */
export const PICTURE_SIZE = 10_000_000;

/** What kind of picture this really is, or null if it is neither of the two that the page makes. */
export function kindOf(picture: Uint8Array): "png" | "jpeg" | null {
  const starts = (...bytes: number[]) => bytes.every((byte, i) => picture[i] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "png";
  return starts(0xff, 0xd8, 0xff) ? "jpeg" : null;
}

/** The pictures the page sent, or an error whose message is for the user. */
export function readPictures(sent: unknown): Uint8Array[] {
  const pictures = Array.isArray(sent) ? sent : [];
  if (pictures.length > MOST_PICTURES) throw new Error(`A message can hold ${MOST_PICTURES} pictures at most.`);
  if (!pictures.every((one) => one instanceof Uint8Array && one.length <= PICTURE_SIZE && kindOf(one)))
    throw new Error("One of the pictures can't be sent.");
  return pictures;
}
