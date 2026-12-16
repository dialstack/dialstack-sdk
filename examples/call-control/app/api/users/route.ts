import { NextResponse } from 'next/server';
import { server } from '@/lib/dialstack';

export const dynamic = 'force-dynamic';

/**
 * The account's users and voice apps, with their extensions: the board names
 * whoever is on a call with them, gives each a tile, and offers them as
 * transfer targets. Only display fields are passed to the browser. The first
 * 100 of each are enough for a demo; a larger account would page through
 * `next_page_url`.
 */
export async function GET() {
  try {
    const { dialstack, onAccount } = server();
    const [people, apps] = await Promise.all([
      dialstack.users.list({ limit: 100, expand: ['extensions'] }, onAccount),
      dialstack.voiceApps.list({ limit: 100, expand: ['extensions'] }, onAccount),
    ]);
    const users = [
      ...people.data.map((u) => ({
        id: u.id,
        name: u.name ?? '',
        extension: u.extensions?.data?.[0]?.number ?? null,
      })),
      ...apps.data.map((a) => ({
        id: a.id,
        name: a.name,
        extension: a.extensions?.data?.[0]?.number ?? null,
        voiceApp: true,
      })),
    ];
    return NextResponse.json({ users });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
