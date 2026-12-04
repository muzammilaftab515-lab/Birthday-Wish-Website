import { NextResponse } from 'next/server';
import getMongoClient from '../../../../lib/mongodb';

export const runtime = 'nodejs';

export async function GET(_request, { params }) {
  const { code } = await params;
  if (!/^[A-Za-z0-9]{10}$/.test(code)) {
    return NextResponse.json({ error: 'This surprise link is invalid.' }, { status: 400 });
  }

  try {
    const client = await getMongoClient();
    const surprise = await client.db(process.env.MONGODB_DB || 'birthday_surprise')
      .collection('surprises').findOne({ short_code: code }, { projection: { _id: 0, payload: 1 } });
    if (!surprise) return NextResponse.json({ error: 'This surprise link does not exist or is no longer available.' }, { status: 404 });
    return NextResponse.json(surprise.payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Could not load birthday surprise:', error);
    return NextResponse.json({ error: 'Could not load this surprise.' }, { status: 500 });
  }
}
