import {
  ChannelType,
  Client,
  GatewayIntentBits,
  OverwriteType,
  PermissionFlagsBits,
} from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRooms } from "../bot/rooms";

const GUILD = "100000000000000001";
const ROOM = "100000000000000002";
const THREAD = "100000000000000003";
const OWNER = "200000000000000001";
const BOT = "200000000000000002";
const FRIEND = "200000000000000003";
const FRIENDS = "300000000000000001";
const { ViewChannel, SendMessages, Administrator } = PermissionFlagsBits;

type Overwrite = { id: string; allow?: bigint; deny?: bigint };
type Server = {
  /** สิทธิ์ของ @everyone ทั้งเซิร์ฟเวอร์ */
  everyone?: bigint;
  /** role "เพื่อน" และสิทธิ์ทั้งเซิร์ฟเวอร์ของ role นี้ */
  role?: bigint;
  /** จำนวนคนใน role ตามที่ Discord ตอบ null คือไม่ตอบ role นี้ */
  holders?: number | null;
  /** ใครในสองคนนี้มี role นี้ */
  ownerHas?: boolean;
  botHas?: boolean;
  overwrites?: Overwrite[];
  serverOwner?: string;
  /** จำนวนสมาชิกที่บอทจำไว้ตอนต่อ Discord และจำนวนล่าสุด */
  remembered?: number;
  members?: number;
  down?: boolean;
  /** ใช้เธรดในห้องนั้นเป็นห้องสรุป */
  thread?: boolean;
};

/** ใช้ตัวคำนวณสิทธิ์จริงของ discord.js จำลองเฉพาะคำตอบจากเซิร์ฟเวอร์ */
function open({
  everyone = ViewChannel,
  role,
  holders = 1,
  ownerHas,
  botHas,
  overwrites = [],
  serverOwner = OWNER,
  members = 5,
  remembered = members,
  down,
  thread,
}: Server) {
  const client: any = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.user = { id: BOT };
  const roleData = (id: string, name: string, permissions: bigint) => ({
    id,
    name,
    permissions: String(permissions),
    position: 0,
    colors: {},
  });
  const member = (id: string, has?: boolean) => ({
    user: { id, username: id },
    roles: has ? [FRIENDS] : [],
    joined_at: "2026-01-01T00:00:00Z",
  });
  const server = {
    id: GUILD,
    name: "บ้าน",
    owner_id: serverOwner,
    roles: [
      roleData(GUILD, "@everyone", everyone),
      ...(role === undefined ? [] : [roleData(FRIENDS, "เพื่อน", role)]),
    ],
    emojis: [],
    stickers: [],
  };
  const replies: Record<string, unknown> = {
    [`/guilds/${GUILD}`]: { ...server, approximate_member_count: members },
    [`/guilds/${GUILD}/roles/member-counts`]:
      holders === null ? {} : { [FRIENDS]: holders },
    [`/guilds/${GUILD}/members/${OWNER}`]: member(OWNER, ownerHas),
    [`/guilds/${GUILD}/members/${BOT}`]: member(BOT, botHas),
  };
  client.rest.get = async (route: string) => {
    if (down) throw new Error("503");
    if (!(route in replies)) throw new Error(`ไม่ได้จำลอง ${route}`);
    return replies[route];
  };
  client.guilds._add({
    ...server,
    member_count: remembered,
    threads: [
      {
        id: THREAD,
        type: ChannelType.PublicThread,
        name: "summary",
        guild_id: GUILD,
        parent_id: ROOM,
      },
    ],
    // ที่จำไว้ตอนต่อ Discord ยังไม่มีใครได้ role
    members: [member(OWNER), member(BOT)],
    channels: [
      {
        id: ROOM,
        type: ChannelType.GuildText,
        name: "summary",
        guild_id: GUILD,
        permission_overwrites: overwrites.map(
          ({ id, allow = 0n, deny = 0n }) => ({
            id,
            type: [GUILD, FRIENDS].includes(id)
              ? OverwriteType.Role
              : OverwriteType.Member,
            allow: String(allow),
            deny: String(deny),
          }),
        ),
      },
    ],
  });
  const rooms = createRooms(client, {
    ownerId: OWNER,
    guildId: GUILD,
    channelId: ROOM,
    summaryChannelId: ROOM,
  });
  return { rooms, channel: client.channels.cache.get(thread ? THREAD : ROOM) };
}
const outsiders = (server: Server) => {
  const { rooms, channel } = open(server);
  return rooms.outsiders(channel);
};
/** ห้องส่วนตัวที่ให้เห็นแค่เจ้าของกับบอท */
const PRIVATE: Overwrite[] = [
  { id: GUILD, deny: ViewChannel },
  { id: OWNER, allow: ViewChannel },
  { id: BOT, allow: ViewChannel },
];

describe("ใครเห็นห้องนอกจากเจ้าของกับบอท", () => {
  it.each<[string, Server]>([
    ["เซิร์ฟเวอร์มีแค่สองสมาชิก แม้ห้องเปิด", { members: 2 }],
    ["ห้องส่วนตัว", { overwrites: PRIVATE }],
    ["เธรดในห้องส่วนตัว", { overwrites: PRIVATE, thread: true }],
    [
      "role ของเพื่อนเห็นห้องอื่น แต่ห้องนี้ปิดไว้",
      { role: ViewChannel, overwrites: PRIVATE },
    ],
    [
      "เพื่อนที่เพิ่มไว้มีแค่สิทธิ์อื่น ไม่ได้สิทธิ์ดูห้อง",
      {
        overwrites: [
          ...PRIVATE,
          { id: FRIEND, allow: SendMessages, deny: ViewChannel },
        ],
      },
    ],
    [
      "role ที่ไม่มีใครถือ",
      {
        role: 0n,
        holders: 0,
        overwrites: [...PRIVATE, { id: FRIENDS, allow: ViewChannel }],
      },
    ],
    [
      "role ผู้ดูแลที่มีแค่เจ้าของ ซึ่งเพิ่งได้หลังเปิดบอท",
      { role: Administrator, ownerHas: true, overwrites: PRIVATE },
    ],
    [
      "role ที่มีแค่เจ้าของกับบอท",
      {
        role: 0n,
        holders: 2,
        ownerHas: true,
        botHas: true,
        overwrites: [...PRIVATE, { id: FRIENDS, allow: ViewChannel }],
      },
    ],
  ])("ไม่มี: %s", async (_, server) => {
    expect(await outsiders(server)).toBeNull();
  });

  it.each<[string, Server, string]>([
    ["ห้องเปิดให้ทุกคน", {}, "ทุกคนในเซิร์ฟเวอร์"],
    [
      "มีคนเข้าเซิร์ฟเวอร์หลังเปิดบอท",
      { remembered: 2, members: 3 },
      "ทุกคนในเซิร์ฟเวอร์",
    ],
    [
      "เพิ่มเพื่อนเป็นรายคน",
      { overwrites: [...PRIVATE, { id: FRIEND, allow: ViewChannel }] },
      "คนที่เพิ่มไว้ในห้อง",
    ],
    [
      "เธรดในห้องที่เพิ่มเพื่อนไว้",
      {
        overwrites: [...PRIVATE, { id: FRIEND, allow: ViewChannel }],
        thread: true,
      },
      "คนที่เพิ่มไว้ในห้อง",
    ],
    [
      "เพิ่ม role ของเพื่อนในห้อง",
      {
        role: 0n,
        overwrites: [...PRIVATE, { id: FRIENDS, allow: ViewChannel }],
      },
      "คนใน role เพื่อน",
    ],
    [
      "@everyone ดูไม่ได้ แต่ role ของเพื่อนดูได้ทั้งเซิร์ฟเวอร์",
      { everyone: 0n, role: ViewChannel },
      "คนใน role เพื่อน",
    ],
    [
      "เพื่อนเป็นผู้ดูแล จึงเห็นทุกห้อง",
      { role: Administrator, overwrites: PRIVATE },
      "คนใน role เพื่อน",
    ],
    [
      "เจ้าของกับเพื่อนอยู่ role เดียวกัน",
      {
        role: Administrator,
        holders: 2,
        ownerHas: true,
        overwrites: PRIVATE,
      },
      "คนใน role เพื่อน",
    ],
    [
      "Discord ไม่บอกจำนวนคนของ role",
      { role: Administrator, holders: null, overwrites: PRIVATE },
      "คนใน role เพื่อน",
    ],
    [
      "เซิร์ฟเวอร์เป็นของคนอื่น",
      { serverOwner: FRIEND, members: 2, overwrites: PRIVATE },
      "เจ้าของเซิร์ฟเวอร์",
    ],
  ])("มี: %s", async (_, server, who) => {
    expect(await outsiders(server)).toBe(who);
  });

  it("ถาม Discord ไม่ได้ ไม่ตอบว่าไม่มีใครเห็น", async () => {
    await expect(
      outsiders({ overwrites: PRIVATE, down: true }),
    ).rejects.toThrow("503");
  });
});

describe("เตือนใน log เมื่อคนอื่นเห็นห้องสลิป", () => {
  afterEach(() => void vi.restoreAllMocks());
  /** ตรวจแบบเดียวกับตอนเปิดบอท แล้วคืนข้อความที่เตือน */
  async function warnings(server: Server): Promise<string[]> {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { rooms, channel } = open(server);
    rooms.checkPermissions(channel, {});
    await rooms.warnOutsiders(channel);
    return warn.mock.calls.map(([line]) => String(line));
  }
  it("ห้องส่วนตัวไม่เตือน", async () => {
    expect(await warnings({ overwrites: PRIVATE })).toEqual([]);
  });
  it.each<[string, Server, string]>([
    [
      "เพื่อนที่เพิ่มไว้รายคน",
      { overwrites: [...PRIVATE, { id: FRIEND, allow: ViewChannel }] },
      "คนที่เพิ่มไว้ในห้อง",
    ],
    [
      "เพื่อนที่เห็นผ่าน role",
      { role: Administrator, overwrites: PRIVATE },
      "คนใน role เพื่อน",
    ],
    ["ห้องเปิด", {}, "ทุกคนในเซิร์ฟเวอร์"],
    [
      "มีคนเข้าเซิร์ฟเวอร์หลังเปิดบอท",
      { remembered: 2, members: 3 },
      "ทุกคนในเซิร์ฟเวอร์",
    ],
  ])("%s เตือนครั้งเดียว", async (_, server, who) => {
    const lines = await warnings(server);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`${who} เห็นห้อง #summary`);
    expect(lines[0]).toContain("ควรตั้งเป็นห้องส่วนตัว");
  });
  it("ถาม Discord ไม่ได้ บอกว่าตรวจไม่ได้ และไม่โยน error", async () => {
    const lines = await warnings({ overwrites: PRIVATE, down: true });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("ตรวจไม่ได้ว่าใครเห็นห้อง #summary");
  });
});
