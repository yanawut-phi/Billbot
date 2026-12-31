import sharp, { type OverlayOptions } from "sharp";

/** QR สมมติ เก็บเป็นตารางจุดดำขาว แถวละหนึ่งเลขฐานสิบหก */
const MODULES = {
  /** 004000060000010103002021900021231231212000115102TH91049C30 */
  slip: "1fdec2f7f 105a89641 17473005d 17557d05d 17494f45d 104983541 1fd55557f 001c09600 16ee0bd4b 0a1a42fe7 1ecd4d249 1aa0d20d0 07e52d018 09111f48a 1acd3b536 0eb414964 127ef2b75 1b0e3c259 12fa24924 1b3ecd24a 1b6ed7dae 158ba6fe7 01e9c9255 0c0056093 1449ff1f9 0010ef51a 1fd5dbf52 105fa2915 1744517f5 175f7f0a1 1752b49ec 104dac149 1fdc4bc9c",
  /** https://example.com/promotion */
  ad: "1fd8e47f 1056eb41 175ec05d 174a685d 175da65d 1043c841 1fd5557f 00094300 13f2fb97 08394eb6 015d4094 16126b49 1255c161 143f017f 07536335 148ed455 1ec92328 1e320716 1e7bde79 1aa2b08c 1bcd89fe 00139d18 1fdcb358 10589b13 1755b3f8 1754dc22 17431ab7 104664bd 1fd68fd0",
};

type Options = {
  qr?: keyof typeof MODULES;
  /** ขนาดหนึ่งจุดของ QR เป็นพิกเซล */
  scale?: number;
  width?: number;
  height?: number;
  format?: "png" | "jpeg" | "webp";
  quality?: number;
};

/** รูปคล้ายสลิป: พื้นไล่สี มีแถบข้อความจำลอง และ QR ที่มุมขวาล่าง */
export async function slipImage({
  qr,
  scale = 8,
  width = 1080,
  height = 1920,
  format = "png",
  quality = 80,
}: Options): Promise<Buffer> {
  const layers: OverlayOptions[] = [];
  if (qr) {
    const rows = MODULES[qr].split(" ");
    const size = rows.length;
    const pixels = Buffer.from(
      rows.flatMap((row) =>
        [...BigInt(`0x${row}`).toString(2).padStart(size, "0")].map((bit) =>
          bit === "1" ? 0 : 255,
        ),
      ),
    );
    const input = await sharp(pixels, {
      raw: { width: size, height: size, channels: 1 },
    })
      .resize(size * scale, size * scale, { kernel: "nearest" })
      .extend({
        top: 4 * scale,
        bottom: 4 * scale,
        left: 4 * scale,
        right: 4 * scale,
        background: "white",
      })
      .png()
      .toBuffer();
    const side = (size + 8) * scale;
    layers.push({
      input,
      left: width - side - 40,
      top: height - side - 60,
    });
  }
  const lines = Array.from(
    { length: 14 },
    (_, i) =>
      `<rect x="${60 + (i % 3) * 40}" y="${120 + i * 70}" width="${300 + ((i * 97) % 400)}" height="28" fill="#333"/>`,
  ).join("");
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#5b2d90"/><stop offset="1" stop-color="#e8dff5"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>${lines}</svg>`,
    ),
  )
    .composite(layers)
    .toFormat(format, { quality })
    .toBuffer();
}
