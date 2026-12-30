import {
  DefaultRestOptions,
  type ResponseLike,
  type RESTOptions,
} from "discord.js";

/**
 * discord.js เลิกจับเวลาทันทีที่ได้หัวคำตอบ ถ้า Discord เงียบกลางคัน คิวของบอทจะค้างตลอดไป
 * จึงอ่านเนื้อให้จบก่อนคืนคำตอบ เพดานเวลาจะได้ครอบคลุมทั้งหมด
 */
export const makeRequest: RESTOptions["makeRequest"] = async (url, init) => {
  const response = await DefaultRestOptions.makeRequest(url, init);
  const body = await response.arrayBuffer();
  const { status, statusText, headers } = response;
  // คำตอบ 204 ห้ามมีเนื้อ แม้จะเป็นเนื้อว่าง
  return new Response(body.byteLength ? body : null, {
    status,
    statusText,
    headers: [...headers],
    // ชนิดของ ReadableStream จาก DOM กับ Node ต่างกัน แต่ตัวจริงเป็นตัวเดียวกัน
  }) as unknown as ResponseLike;
};
